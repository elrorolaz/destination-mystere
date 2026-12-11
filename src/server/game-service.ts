// Service de jeu : toute la vérité reste ici (§2, §7). Le client ne reçoit
// jamais la destination ni le « journey » d'une manche avant sa fin ; les
// indices sont servis selon le nombre d'essais réellement enregistré.
//
// Un MATCH du jour = ROUTE_COUNT itinéraires (3) joués l'un après l'autre.
// GameSession = le match (currentRouteIndex, totalScore) ; RouteSession = une
// manche (un itinéraire) ; Guess = une proposition de la manche courante.

import { db } from "../lib/db.ts";
import { haversineKm } from "../lib/geo/haversine.ts";
import { parisDateKey, challengeDateFromKey } from "../lib/paris-date.ts";
import type {
  PublicChallengeState,
  PublicGuess,
  PublicRouteResult,
  PublicStatus,
} from "../lib/game-types.ts";
import { ROUTE_COUNT } from "../lib/game-types.ts";
import {
  ensureTodayRoutes,
  getRoute,
  type RouteWithCities,
} from "./challenge-store.ts";
import { getSnapperForFloor } from "./cities.ts";
import { minPopulationForSlot } from "./daily-challenge.ts";
import {
  minPopulationForDifficulty,
  type OnDemandDifficulty,
} from "../lib/on-demand.ts";
import { SCOPE_FILTERS } from "./scope-filters.ts";
import { ensureAdHocRoutesUpTo, kickAdHocFill } from "./ad-hoc-fill.ts";
import { distanceBandFor } from "../lib/format/distance-band.ts";
import { unlockedHints } from "./hints.ts";
import {
  MAX_ATTEMPTS,
  applyRouteMultiplier,
  proximityScore,
  routeScoreMultiplier,
  standardScore,
} from "./scoring.ts";
import type { Journey } from "./routing/types.ts";

export class GameError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/**
 * Seuil de population de la DESTINATION pour la manche courante d'un invité
 * (difficulté échelonnée : 50 000 / 20 000 / 0 selon l'itinéraire 1/2/3).
 * Utilisé pour n'afficher et ne rendre cliquables QUE les villes possibles.
 * Sans session (pas encore de partie) : seuil du 1ᵉʳ itinéraire.
 */
export async function currentRouteFloor(guestKey: string | undefined): Promise<number> {
  if (!guestKey) return minPopulationForSlot(1);
  // Partie à la demande en cours : le seuil vient de la difficulté choisie.
  const adhoc = await getActiveAdHocSession(guestKey);
  if (adhoc?.adHocMatch) {
    return minPopulationForDifficulty(adhoc.adHocMatch.difficulty as OnDemandDifficulty);
  }
  const challengeDate = challengeDateFromKey(parisDateKey());
  const session = await db.gameSession.findUnique({
    where: { guestKey_challengeDate: { guestKey, challengeDate } },
  });
  return minPopulationForSlot(session ? session.currentRouteIndex : 1);
}

/**
 * Pays des villes éligibles (carte + snap) pour la partie en cours : "FR"
 * quand un match à la demande au périmètre France est actif, null sinon
 * (quotidien / Europe : aucune restriction de pays). Lu côté serveur depuis
 * la session — jamais depuis un paramètre client. Filtre du ScopeFilter.
 */
export async function currentDestCountry(guestKey: string | undefined): Promise<string | null> {
  if (!guestKey) return null;
  const adhoc = await getActiveAdHocSession(guestKey);
  const scope = adhoc?.adHocMatch?.scope;
  if (scope === "europe" || scope === "france") return SCOPE_FILTERS[scope].destCountry;
  return null;
}

/**
 * La partie en cours affiche-t-elle la distance au but ? false quand un match
 * à la demande est configuré avec distance=0 (M6) — dans ce cas AUCUNE
 * distance n'est servie (ni au but, ni dans le snap public). Quotidien : true.
 */
export async function currentShowDistance(guestKey: string | undefined): Promise<boolean> {
  if (!guestKey) return true;
  const adhoc = await getActiveAdHocSession(guestKey);
  if (adhoc?.adHocMatch) return adhoc.adHocMatch.showDistance;
  return true;
}

/** Match du jour d'un invité, identifié par son cookie httpOnly (M3 ; M4 : comptes). */
export async function getOrCreateSession(guestKey: string) {
  const challengeDate = challengeDateFromKey(parisDateKey());
  const existing = await db.gameSession.findUnique({
    where: { guestKey_challengeDate: { guestKey, challengeDate } },
  });
  if (existing) return existing;
  try {
    return await db.gameSession.create({
      data: { guestKey, challengeDate, status: "ACTIVE" },
    });
  } catch {
    // Concurrence : une autre requête a créé la session entre-temps.
    const raced = await db.gameSession.findUnique({
      where: { guestKey_challengeDate: { guestKey, challengeDate } },
    });
    if (!raced) throw new GameError("Impossible de créer la session", 500);
    return raced;
  }
}

/** Manche (itinéraire) `routeIndex` du match, créée à la première entrée. */
async function getOrCreateRouteSession(sessionId: string, routeIndex: number) {
  const existing = await db.routeSession.findUnique({
    where: { sessionId_routeIndex: { sessionId, routeIndex } },
  });
  if (existing) return existing;
  try {
    return await db.routeSession.create({
      data: { sessionId, routeIndex, status: "ACTIVE" },
    });
  } catch {
    const raced = await db.routeSession.findUnique({
      where: { sessionId_routeIndex: { sessionId, routeIndex } },
    });
    if (!raced) throw new GameError("Impossible de créer la manche", 500);
    return raced;
  }
}

export interface CityCore {
  id: string;
  name: string;
  country: string;
  lat: number;
  lng: number;
}

export interface ChallengeInput {
  journey: Journey;
  totalDurationMin: number;
  originCity: CityCore;
  destinationCity: CityCore;
  originCityId: string;
  destCityId: string;
}

export interface GuessInput {
  attemptNumber: number;
  snappedCity: CityCore;
  correct: boolean;
}

/** Réduction de RouteWithCities (Prisma) vers l'entrée pure du builder. */
export function toRouteInput(route: RouteWithCities): ChallengeInput & { routeIndex: number } {
  return {
    routeIndex: route.routeIndex,
    journey: route.journey as unknown as Journey,
    totalDurationMin: route.totalDurationMin,
    originCity: route.originCity,
    destinationCity: route.destinationCity,
    originCityId: route.originCityId,
    destCityId: route.destCityId,
  };
}

/** Entrée d'une manche du match pour buildPublicState (données serveur seules). */
export interface MatchRouteInput {
  /** 1..ROUTE_COUNT. */
  index: number;
  /** Itinéraire du jour (null si pas encore généré → manche PENDING). */
  route: (ChallengeInput & { routeIndex: number }) | null;
  /** Manche jouée (null = pas encore commencée). */
  session: { status: string; attemptCount: number; score: number } | null;
  /** Propositions de cette manche. */
  guesses: GuessInput[];
}

function toPublicCity(c: CityCore) {
  return { name: c.name, country: c.country, lat: c.lat, lng: c.lng };
}

/**
 * État public du match — fonction PURE, testée (§7) : pour chaque manche,
 * la destination et le journey ne sont projetés qu'en fin de manche ; les
 * manches non terminées ne révèlent que leur statut (PENDING/ACTIVE).
 * `routes` fait exactement ROUTE_COUNT entrées (index 1..3) ; la manche
 * courante est `routes[currentRouteIndex - 1]`.
 */
export interface PublicStateOptions {
  /** Seuil de population de la destination par manche (défaut : minPopulationForSlot). */
  destFloor?: (routeIndex: number) => number;
  /** Multiplicateur de score par manche (défaut : routeScoreMultiplier(index, routes.length)). */
  multiplier?: (routeIndex: number) => number;
  /** Afficher la distance au but après chaque essai (défaut true). */
  showDistance?: boolean;
  /** Périmètre du match, exposé au client pour le centrage de la carte. */
  scope?: string | null;
}

export function buildPublicState(
  dateKey: string,
  routes: readonly MatchRouteInput[],
  currentRouteIndex: number,
  opts: PublicStateOptions = {},
): PublicChallengeState {
  const routeCount = routes.length;
  const destFloor = opts.destFloor ?? minPopulationForSlot;
  const multiplier = opts.multiplier ?? ((i: number) => routeScoreMultiplier(i, routeCount));
  const showDistance = opts.showDistance ?? true;
  const matchScope = opts.scope ?? null;
  const routeResults: PublicRouteResult[] = routes.map((r) => {
    if (!r.session) {
      return {
        index: r.index,
        status: "PENDING",
        attemptCount: 0,
        score: 0,
        origin: null,
        destination: null,
        lastDistanceKm: null,
        lastBand: null,
        squares: "",
        destMinPopulation: destFloor(r.index),
      };
    }
    const finished = r.session.status !== "ACTIVE";
    const dest = r.route?.destinationCity ?? null;
    const lastGuess = r.guesses[r.guesses.length - 1];
    return {
      index: r.index,
      status: r.session.status as PublicStatus,
      attemptCount: r.session.attemptCount,
      score: r.session.score,
      origin: finished && r.route ? toPublicCity(r.route.originCity) : null,
      destination: finished && dest ? toPublicCity(dest) : null,
      lastDistanceKm:
        showDistance && finished && lastGuess && dest
          ? Math.round(
              haversineKm(lastGuess.snappedCity.lat, lastGuess.snappedCity.lng, dest.lat, dest.lng),
            )
          : null,
      // M6 : sans distance précise, seule la bande « floue » (mot + couleur)
      // est servie — seuils divisés par deux pour un périmètre France.
      lastBand:
        !showDistance && finished && lastGuess && dest
          ? distanceBandFor(
              haversineKm(lastGuess.snappedCity.lat, lastGuess.snappedCity.lng, dest.lat, dest.lng),
              matchScope,
            )
          : null,
      squares: r.guesses.map((g) => (g.correct ? "🟩" : "🟥")).join(""),
      destMinPopulation: destFloor(r.index),
    };
  });

  const totalScore = routeResults
    .filter((r) => r.status !== "PENDING" && r.status !== "ACTIVE")
    .reduce((acc, r) => acc + r.score, 0);
  const last = routeResults[routeCount - 1];
  const matchFinished = !!last && last.status !== "PENDING" && last.status !== "ACTIVE";

  const cur = routes[Math.min(Math.max(currentRouteIndex, 1), routeCount) - 1];
  if (!cur?.route) {
    throw new GameError("Itinéraire courant indisponible", 503);
  }
  const journey = cur.route.journey;
  const session = cur.session ?? { status: "ACTIVE", attemptCount: 0, score: 0 };
  const finished = session.status !== "ACTIVE";
  const dest = cur.route.destinationCity;
  const failed = cur.guesses.filter((g) => !g.correct).length;

  const publicGuesses: PublicGuess[] = cur.guesses.map((g) => {
    // Paramètre de partie (M6) : avec distance → km ; sans distance →
    // UNIQUEMENT la bande floue (mot + couleur), jamais de kilométrage.
    const d = haversineKm(g.snappedCity.lat, g.snappedCity.lng, dest.lat, dest.lng);
    return {
      attemptNumber: g.attemptNumber,
      city: toPublicCity(g.snappedCity),
      distanceKm: showDistance ? Math.round(d) : null,
      distanceBand: showDistance ? null : distanceBandFor(d, matchScope),
      correct: g.correct,
    };
  });

  return {
    date: dateKey,
    routeIndex: cur.route.routeIndex,
    routeCount,
    routeMultiplier: multiplier(cur.route.routeIndex),
    /** Seuil de population de la destination de la manche courante (niveau de difficulté). */
    destMinPopulation: destFloor(cur.route.routeIndex),
    matchFinished,
    totalScore,
    showDistance,
    matchScope,
    routeResults,
    origin: toPublicCity(cur.route.originCity),
    totalDurationMin: cur.route.totalDurationMin,
    status: session.status as PublicStatus,
    attemptCount: session.attemptCount,
    score: session.score,
    guesses: publicGuesses,
    // Indice E : le pays de la destination est un indice comme les autres
    // (débloqué après le 5e essai manqué) — servi uniquement par le serveur.
    hints: unlockedHints(journey, failed, dest.country),
    destination: finished ? toPublicCity(dest) : null,
    journey: finished
      ? {
          totalDurationMin: journey.totalDurationMin,
          segments: journey.segments.map((s) => ({
            index: s.index,
            kind: s.kind,
            modeDetail: s.modeDetail,
            lineOrCarrier: s.lineOrCarrier,
            durationMin: s.durationMin,
            from: s.from,
            to: s.to,
          })),
        }
      : null,
  };
}

/** Une route stockée d'un match à la demande (élément du JSON AdHocMatch.routes). */
export interface StoredAdHocRoute {
  routeIndex: number;
  originCityId: string;
  destCityId: string;
  journey: Journey;
  totalDurationMin: number;
}

/** Contexte d'un match (quotidien ou à la demande) pour le service de jeu. */
export interface MatchContext {
  /** Libellé de date (clé AAAA-MM-JJ, ou « adhoc:<id> »). */
  dateKey: string;
  routeCount: number;
  destFloor: (routeIndex: number) => number;
  multiplier: (routeIndex: number) => number;
  /** Itinéraire `routeIndex` (1..routeCount), villes résolues. Null si absent. */
  routeAt: (routeIndex: number) => Promise<(ChallengeInput & { routeIndex: number }) | null>;
  /**
   * Pays des villes éligibles comme destination (filtre carte + snap) :
   * "FR" pour un périmètre France, null = aucune restriction (quotidien,
   * Europe). Vient du ScopeFilter du périmètre (scope-filters.ts).
   */
  destCountry: string | null;
  /** Afficher la distance au but après chaque essai (paramètre de partie). */
  showDistance: boolean;
  /** Périmètre du match ("europe" | "france" | "tutorial"), null = quotidien. */
  scope: string | null;
}

type SessionRef = {
  id: string;
  matchMode: string;
  adHocMatchId: string | null;
  currentRouteIndex: number;
};

/** Contexte du match d'une session : à la demande (AdHocMatch) ou quotidien. */
export async function matchContextForSession(session: SessionRef): Promise<MatchContext> {
  if (session.matchMode === "ON_DEMAND" && session.adHocMatchId) {
    const match = await db.adHocMatch.findUnique({ where: { id: session.adHocMatchId } });
    if (!match) throw new GameError("Match à la demande introuvable", 404);
    const stored = match.routes as unknown as StoredAdHocRoute[];
    // Génération progressive : routeCount = nombre de manches PRévU (match.rounds),
    // pas seulement les routes déjà calculées — les manches manquantes restent
    // PENDING côté client. Le remplissage arrière-plan est (re)déclenché à
    // chaque lecture : ainsi, même si le process a été recyclé (serverless),
    // les routes 2..N continuent d'être calculées pendant la manche 1.
    const routeCount = match.rounds > 0 ? match.rounds : stored.length;
    if (stored.length < routeCount) kickAdHocFill(match.id);
    const floor = minPopulationForDifficulty(match.difficulty as OnDemandDifficulty);
    // Filtre de périmètre : pays des villes éligibles (ScopeFilter paramétré).
    const scopeFilter =
      match.scope === "europe" || match.scope === "france"
        ? SCOPE_FILTERS[match.scope]
        : null;
    return {
      dateKey: "adhoc:" + match.id,
      routeCount,
      destFloor: () => floor,
      multiplier: (i) => routeScoreMultiplier(i, routeCount),
      destCountry: scopeFilter?.destCountry ?? null,
      showDistance: match.showDistance ?? true,
      scope: match.scope,
      routeAt: async (i) => {
        const r = stored.find((x) => x.routeIndex === i);
        if (!r) return null;
        const [origin, dest] = await Promise.all([
          db.city.findUnique({ where: { id: r.originCityId } }),
          db.city.findUnique({ where: { id: r.destCityId } }),
        ]);
        if (!origin || !dest) return null;
        return {
          routeIndex: r.routeIndex,
          journey: r.journey,
          totalDurationMin: r.totalDurationMin,
          originCity: origin,
          destinationCity: dest,
          originCityId: r.originCityId,
          destCityId: r.destCityId,
        };
      },
    };
  }
  // Match quotidien (mode DAILY).
  const date = challengeDateFromKey(parisDateKey());
  return {
    dateKey: parisDateKey(),
    routeCount: ROUTE_COUNT,
    destFloor: minPopulationForSlot,
    multiplier: (i) => routeScoreMultiplier(i, ROUTE_COUNT),
    destCountry: null,
    showDistance: true,
    scope: null,
    routeAt: async (i) => {
      const r = await getRoute(date, i);
      return r ? toRouteInput(r) : null;
    },
  };
}

/** Propositions d'une manche (lecture DB). */
async function guessesForRouteSession(routeSessionId: string): Promise<GuessInput[]> {
  const rows = await db.guess.findMany({
    where: { routeSessionId },
    orderBy: { attemptNumber: "asc" },
  });
  const cities = await db.city.findMany({
    where: { id: { in: rows.map((r) => r.snappedCityId) } },
  });
  const byId = new Map(cities.map((c) => [c.id, c]));
  return rows.map((r) => ({
    attemptNumber: r.attemptNumber,
    snappedCity: byId.get(r.snappedCityId) as CityCore,
    correct: r.correct,
  }));
}

/** Entrées des manches d'une session + contexte du match (données serveur). */
async function matchInputsForSession(
  session: SessionRef,
): Promise<{ inputs: MatchRouteInput[]; ctx: MatchContext }> {
  const ctx = await matchContextForSession(session);
  const inputs: MatchRouteInput[] = [];
  for (let slot = 1; slot <= ctx.routeCount; slot++) {
    const route = await ctx.routeAt(slot);
    const rs = await db.routeSession.findUnique({
      where: { sessionId_routeIndex: { sessionId: session.id, routeIndex: slot } },
    });
    inputs.push({
      index: slot,
      route,
      session: rs ? { status: rs.status, attemptCount: rs.attemptCount, score: rs.score } : null,
      guesses: rs ? await guessesForRouteSession(rs.id) : [],
    });
  }
  return { inputs, ctx };
}

/** État public d'une session, quel que soit le mode de son match. */
async function stateForSession(session: SessionRef): Promise<PublicChallengeState> {
  // La session est RELUE en base : après un changement de manche (nextRoute),
  // l'objet en mémoire est périmé (currentRouteIndex) — relire évite de
  // renvoyer la manche précédente (bug « impossible de passer au suivant »).
  const fresh = await db.gameSession.findUnique({ where: { id: session.id } });
  if (!fresh) throw new GameError("Session introuvable", 404);
  const { inputs, ctx } = await matchInputsForSession(fresh);
  const currentRouteIndex = Math.min(Math.max(fresh.currentRouteIndex, 1), ctx.routeCount);
  return buildPublicState(ctx.dateKey, inputs, currentRouteIndex, {
    destFloor: ctx.destFloor,
    multiplier: ctx.multiplier,
    showDistance: ctx.showDistance,
    scope: ctx.scope,
  });
}

async function stateFor(guestKey: string): Promise<PublicChallengeState> {
  const session = await getOrCreateSession(guestKey);
  return stateForSession(session);
}

/** Session (match) À LA DEMANDE active d'un invité, avec son AdHocMatch. Null si aucune. */
export async function getActiveAdHocSession(guestKey: string) {
  return db.gameSession.findFirst({
    where: { guestKey, matchMode: "ON_DEMAND", status: "ACTIVE" },
    // Ordre DÉTERMINISTE : startedAt peut être identique (deux créations dans
    // la même milliseconde) — le tie-break sur l'id évite que la session
    // « active » bascule d'une requête à l'autre (bug « itinéraire changé en
    // cours de partie » quand deux sessions ACTIVE coexistaient).
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    include: { adHocMatch: true },
  });
}

/**
 * État public du match du jour pour cet invité : calcule les TROIS itinéraires
 * du jour à l'initialisation s'ils manquent (puis plus rien jusqu'à relancer
 * une partie), puis projette l'état.
 */
export async function getPublicState(guestKey: string): Promise<PublicChallengeState> {
  const routes = await ensureTodayRoutes();
  if (routes.length === 0) throw new GameError("Aucun itinéraire pour aujourd'hui", 404);
  return stateFor(guestKey);
}

/** Limitation de débit sur /api/guess (§7 : ~1 req/s par invité). */
const lastGuessAt = new Map<string, number>();
const GUEST_MIN_INTERVAL_MS = 900;

/**
 * Traite une proposition (§1.2) sur la manche courante d'une session (quel que
 * soit le mode du match) : le client n'envoie QUE lat/lng ; le serveur
 * rattache à la ville la plus proche, vérifie, compte l'essai, débloque
 * l'indice et calcule le score. Retourne le nouvel état.
 */
async function submitGuessInSession(
  guestKey: string,
  session: SessionRef,
  ctx: MatchContext,
  clickLat: number,
  clickLng: number,
): Promise<PublicChallengeState> {
  const routeIndex = Math.min(Math.max(session.currentRouteIndex, 1), ctx.routeCount);
  const route = await ctx.routeAt(routeIndex);
  if (!route) throw new GameError("Aucun itinéraire pour cette manche", 404);

  const routeSession = await getOrCreateRouteSession(session.id, routeIndex);
  if (routeSession.status !== "ACTIVE") {
    throw new GameError("Cet itinéraire est déjà terminé — passez au suivant", 409);
  }

  const now = Date.now();
  const last = lastGuessAt.get(guestKey) ?? 0;
  if (now - last < GUEST_MIN_INTERVAL_MS) {
    throw new GameError("Trop de clics à la suite, ralentissez", 429);
  }
  lastGuessAt.set(guestKey, now);

  // Snap restreint aux villes « possibles » de la manche courante (population
  // ≥ seuil de la destination de l'itinéraire, et pays du périmètre quand le
  // match est à la demande, ex. France) : seules elles sont cliquables.
  const snapper = await getSnapperForFloor(ctx.destFloor(routeIndex), ctx.destCountry);
  const { city } = snapper(clickLat, clickLng);

  const attemptNumber = routeSession.attemptCount + 1;
  const correct = city.id === route.destCityId;
  await db.guess.create({
    data: {
      routeSessionId: routeSession.id,
      attemptNumber,
      clickLat,
      clickLng,
      snappedCityId: city.id,
      correct,
    },
  });

  let status = routeSession.status;
  let score = routeSession.score;
  let finishedAt: Date | null = routeSession.finishedAt;
  if (correct) {
    status = "WON";
    // Score standard × multiplicateur de l'itinéraire (échelonné sur les manches).
    score = applyRouteMultiplier(standardScore(attemptNumber), routeIndex, ctx.routeCount);
    finishedAt = new Date();
  } else if (attemptNumber >= MAX_ATTEMPTS) {
    status = "LOST";
    // Score de proximité : la DERNIÈRE réponse rapporte 250 × (1 − d/300)
    // (multiplicateur inversement proportionnel à sa distance au but, 0 si
    // d > 300 km), puis × multiplicateur de l'itinéraire.
    score = applyRouteMultiplier(
      proximityScore(
        haversineKm(city.lat, city.lng, route.destinationCity.lat, route.destinationCity.lng),
      ),
      routeIndex,
      ctx.routeCount,
    );
    finishedAt = new Date();
  }
  await db.routeSession.update({
    where: { id: routeSession.id },
    data: { attemptCount: attemptNumber, status, score, finishedAt },
  });

  // Met à jour le match : totalScore = somme des manches terminées ; le match
  // est DONE quand la dernière manche est terminée.
  if (status !== "ACTIVE") {
    const all = await db.routeSession.findMany({
      where: { sessionId: session.id },
      select: { routeIndex: true, status: true, score: true },
    });
    const totalScore = all
      .filter((r) => r.status !== "ACTIVE")
      .reduce((acc, r) => acc + r.score, 0);
    const matchDone = routeIndex >= ctx.routeCount;
    await db.gameSession.update({
      where: { id: session.id },
      data: {
        totalScore,
        status: matchDone ? "DONE" : "ACTIVE",
        finishedAt: matchDone ? finishedAt : null,
      },
    });
  }

  return stateForSession(session);
}

/** Proposition sur le match QUOTIDIEN du jour (§1.2). */
export async function submitGuess(
  guestKey: string,
  clickLat: number,
  clickLng: number,
): Promise<PublicChallengeState> {
  const session = await getOrCreateSession(guestKey);
  const ctx = await matchContextForSession(session);
  return submitGuessInSession(guestKey, session, ctx, clickLat, clickLng);
}

/** Proposition sur le match À LA DEMANDE actif (M6). */
export async function submitAdHocGuess(
  guestKey: string,
  clickLat: number,
  clickLng: number,
): Promise<PublicChallengeState> {
  const session = await getActiveAdHocSession(guestKey);
  if (!session) throw new GameError("Aucun match à la demande en cours", 404);
  const ctx = await matchContextForSession(session);
  return submitGuessInSession(guestKey, session, ctx, clickLat, clickLng);
}

/**
 * Passe à l'itinéraire suivant du match d'une session (bouton « Itinéraire
 * suivant »). La manche courante doit être terminée. Match à la demande :
 * l'itinéraire suivant est normalement déjà stocké (généré en arrière-plan
 * pendant la manche précédente) ; sinon il est généré maintenant (await).
 */
async function nextRouteInSession(
  session: SessionRef,
  ctx: MatchContext,
): Promise<PublicChallengeState> {
  const routeIndex = Math.min(Math.max(session.currentRouteIndex, 1), ctx.routeCount);

  const current = await db.routeSession.findUnique({
    where: { sessionId_routeIndex: { sessionId: session.id, routeIndex } },
  });
  if (!current || current.status === "ACTIVE") {
    throw new GameError("La manche en cours n'est pas terminée", 409);
  }
  if (routeIndex >= ctx.routeCount) {
    throw new GameError("Match terminé : tous les itinéraires sont joués", 409);
  }

  const next = routeIndex + 1;
  let route = await ctx.routeAt(next);
  if (!route && session.matchMode === "ON_DEMAND" && session.adHocMatchId) {
    // Génération progressive : la route suivante n'est pas encore stockée
    // (l'arrière-plan n'a pas encore abouti) → on l'attend maintenant, en
    // synchrone, avant de changer de manche.
    await ensureAdHocRoutesUpTo(session.adHocMatchId, next);
    const freshCtx = await matchContextForSession(session);
    route = await freshCtx.routeAt(next);
  }
  if (!route) throw new GameError("Itinéraire suivant indisponible", 503);
  await db.gameSession.update({
    where: { id: session.id },
    data: { currentRouteIndex: next },
  });
  await getOrCreateRouteSession(session.id, next);
  return stateForSession(session);
}

/** Passe à l'itinéraire suivant du match QUOTIDIEN du jour. */
export async function nextRoute(guestKey: string): Promise<PublicChallengeState> {
  const session = await getOrCreateSession(guestKey);
  const ctx = await matchContextForSession(session);
  return nextRouteInSession(session, ctx);
}

/** Passe à l'itinéraire suivant du match À LA DEMANDE actif (M6). */
export async function nextAdHocRoute(guestKey: string): Promise<PublicChallengeState> {
  const session = await getActiveAdHocSession(guestKey);
  if (!session) throw new GameError("Aucun match à la demande en cours", 404);
  const ctx = await matchContextForSession(session);
  return nextRouteInSession(session, ctx);
}

/** État public du match À LA DEMANDE actif (M6). */
export async function getAdHocPublicState(guestKey: string): Promise<PublicChallengeState> {
  const session = await getActiveAdHocSession(guestKey);
  if (!session) throw new GameError("Aucun match à la demande en cours", 404);
  return stateForSession(session);
}

/** Nouvelle partie : supprime le match du jour (manches et propositions). */
export async function resetTodaysSession(guestKey: string): Promise<void> {
  const challengeDate = challengeDateFromKey(parisDateKey());
  const session = await db.gameSession.findUnique({
    where: { guestKey_challengeDate: { guestKey, challengeDate } },
  });
  if (!session) return;
  const routeSessions = await db.routeSession.findMany({
    where: { sessionId: session.id },
    select: { id: true },
  });
  if (routeSessions.length > 0) {
    await db.guess.deleteMany({
      where: { routeSessionId: { in: routeSessions.map((r) => r.id) } },
    });
  }
  await db.routeSession.deleteMany({ where: { sessionId: session.id } });
  // deleteMany (idempotent) : un delete() lèverait P2025 « No record was found
  // for a delete. » si la session a déjà été supprimée par une requête concurrente.
  await db.gameSession.deleteMany({ where: { id: session.id } });
}
