// Génération des matchs À LA DEMANDE (M6, spécification §1.5) : POST /api/match
// reçoit le périmètre (scope), la difficulté et le nombre de tours choisis sur
// /a-la-demande (transmis en query string à /jouer) ; les itinéraires sont
// calculés À LA CRÉATION par le même planner + la même vérification que le
// quotidien (M2), puis stockés dans AdHocMatch.routes — servis ensuite depuis
// la base, jamais régénérés (§7).
//
// Le périmètre filtre les villes UNIQUEMENT via SCOPE_FILTERS (scope-filters.ts)
// : un filtre = prédicats départ/destination + tirage avion + bornes de
// distance. Ajouter un périmètre = ajouter une entrée, sans toucher au reste.
//
// Un seul match à la demande ACTIF par invité : créer un match avec une autre
// configuration remplace l'ancien ; revenir avec la même configuration reprend
// le match en cours (sauf fresh=true, qui force un nouveau match).

import { Prisma } from "@prisma/client";
import { db } from "../lib/db.ts";
import { haversineKm } from "../lib/geo/haversine.ts";
import { parisDateKey } from "../lib/paris-date.ts";
import type { PublicChallengeState } from "../lib/game-types.ts";
import {
  minPopulationForDifficulty,
  type OnDemandConfig,
} from "../lib/on-demand.ts";
import { loadFixtureJourney } from "./challenge-store.ts";
import { getCitiesCache, type CityCache } from "./cities.ts";
import { getMajorAirports } from "./dev-journey.ts";
import {
  GameError,
  getActiveAdHocSession,
  getAdHocPublicState,
  type StoredAdHocRoute,
} from "./game-service.ts";
import { planJourney } from "./routing/planner.ts";
import { defaultRouter, type Router } from "./routing/router.ts";
import { resolveEndpoint } from "./routing/transitous.ts";
import { SCOPE_FILTERS, selectAdHocPair, type ScopeFilter } from "./scope-filters.ts";

/** Limite de créations de matchs à la demande par invité et par jour (§7). */
const MAX_CREATIONS_PER_DAY = 10;
const creationsByGuest = new Map<string, { day: string; count: number }>();

/**
 * Supprime un match à la demande actif (session, manches, propositions, match).
 * Idempotent : deleteMany ne lève PAS « No record was found for a delete. »
 * (P2025) si la session a déjà été supprimée entre-temps — deux POST /api/match
 * concurrents (rechargement rapide, double onglet) peuvent sinon planter ici.
 */
export async function deleteAdHocSession(
  sessionId: string,
  matchId: string | null,
): Promise<void> {
  const routeSessions = await db.routeSession.findMany({
    where: { sessionId },
    select: { id: true },
  });
  if (routeSessions.length > 0) {
    await db.guess.deleteMany({
      where: { routeSessionId: { in: routeSessions.map((r) => r.id) } },
    });
  }
  await db.routeSession.deleteMany({ where: { sessionId } });
  await db.gameSession.deleteMany({ where: { id: sessionId } });
  if (matchId) await db.adHocMatch.deleteMany({ where: { id: matchId } });
}

/* ---------- Génération d'un itinéraire (planner réel + vérification M2) ---------- */

interface GenEnv {
  cache: CityCache;
  airports: Awaited<ReturnType<typeof getMajorAirports>>;
  router: Router;
  filter: ScopeFilter;
  minPop: number;
  seed: string;
  dateKey: string;
  exclude: ReadonlySet<string>;
}

/** Planifie et vérifie la paire, comme generateDailyChallenge (M2). */
async function planPair(
  env: GenEnv,
  origin: (typeof env.cache.cities)[number],
  dest: (typeof env.cache.cities)[number],
  allowAir: boolean,
): Promise<{ journey: StoredAdHocRoute["journey"]; totalDurationMin: number } | null> {
  // Résolutions géocodées indépendantes : en parallèle (un aller-retour de moins
  // sur le chemin critique de la génération).
  const [originEp, destEp] = await Promise.all([
    resolveEndpoint(env.router, origin, true),
    resolveEndpoint(env.router, dest, dest.hasTrainStation),
  ]);
  const planned = await planJourney(
    { ...originEp, country: origin.country },
    { ...destEp, country: dest.country },
    {
      router: env.router,
      airports: env.airports,
      dateKey: env.dateKey,
      allowAir,
    },
  );
  if (!planned.verified.ok) return null;
  return { journey: planned.journey, totalDurationMin: planned.journey.totalDurationMin };
}

/** Génère l'itinéraire `slot` : paires seedées vérifiées, puis tirage aléatoire. */
async function generateAdHocRoute(env: GenEnv, slot: number): Promise<StoredAdHocRoute | null> {
  const isRef = (id: string) => env.cache.clusters.isRef(id);
  const seedKey = env.seed + "#r" + slot;
  // 1) Paires déterministes (seed), vérifiées une à une (comme le quotidien).
  for (let attempt = 0; attempt < 8; attempt++) {
    const pair = selectAdHocPair(
      env.cache.cities,
      seedKey,
      env.filter,
      env.minPop,
      attempt,
      { isRef, exclude: env.exclude },
    );
    if (!pair) break;
    try {
      const planned = await planPair(env, pair.origin, pair.dest, pair.allowAir);
      if (planned) {
        return {
          routeIndex: slot,
          originCityId: pair.origin.id,
          destCityId: pair.dest.id,
          journey: planned.journey,
          totalDurationMin: planned.totalDurationMin,
        };
      }
    } catch {
      // paire sans itinéraire : on essaie la suivante
    }
  }
  // 2) Repli : tirage aléatoire (toujours paramétré par le filtre du périmètre).
  const rand = Math.random;
  const origins = env.cache.cities.filter((c) => env.filter.origin(c) && isRef(c.id));
  const dests = env.cache.cities.filter(
    (c) => env.filter.destination(c) && c.population >= env.minPop && isRef(c.id),
  );
  if (origins.length === 0 || dests.length === 0) return null;
  const allowAir = env.filter.allowAirDraw(rand);
  const minKm = env.filter.minKm(allowAir);
  const maxKm = env.filter.maxKm(allowAir);
  for (let attempt = 0; attempt < 14; attempt++) {
    const origin = origins[Math.floor(rand() * origins.length)];
    const dest = dests[Math.floor(rand() * dests.length)];
    if (!origin || !dest || dest.id === origin.id) continue;
    if (env.exclude.has(origin.id + ">" + dest.id)) continue;
    const km = haversineKm(origin.lat, origin.lng, dest.lat, dest.lng);
    if (km < minKm || km > maxKm) continue;
    try {
      const planned = await planPair(env, origin, dest, allowAir);
      if (planned) {
        return {
          routeIndex: slot,
          originCityId: origin.id,
          destCityId: dest.id,
          journey: planned.journey,
          totalDurationMin: planned.totalDurationMin,
        };
      }
    } catch {
      continue;
    }
  }
  return null;
}

/** Génère les `rounds` itinéraires du match (paires distinctes, vérifiés). */
async function generateAdHocRoutes(config: OnDemandConfig): Promise<StoredAdHocRoute[]> {
  const cache = await getCitiesCache();
  if (!cache) throw new GameError("Aucune ville en base (npm run data:import)", 503);
  const filter = SCOPE_FILTERS[config.scope];
  const env: GenEnv = {
    cache,
    airports: await getMajorAirports(),
    router: defaultRouter(),
    filter,
    minPop: minPopulationForDifficulty(config.difficulty),
    seed: crypto.randomUUID(),
    dateKey: parisDateKey(),
    exclude: new Set<string>(),
  };
  const routes: StoredAdHocRoute[] = [];
  for (let slot = 1; slot <= config.rounds; slot++) {
    const route = await generateAdHocRoute(env, slot);
    if (!route) {
      throw new GameError(
        "Impossible de générer un itinéraire " + slot + " pour ce périmètre/difficulté",
        503,
      );
    }
    env.exclude = new Set([...env.exclude, route.originCityId + ">" + route.destCityId]);
    routes.push(route);
  }
  return routes;
}

/* ---------- Création / reprise ---------- */

/** Crée la session ON_DEMAND + la 1ʳᵉ manche du match, renvoie l'état public. */
async function startAdHocSession(
  guestKey: string,
  matchData: {
    scope: string;
    difficulty: string;
    rounds: number;
    showDistance: boolean;
    seed: string;
    routes: StoredAdHocRoute[];
  },
): Promise<PublicChallengeState> {
  const match = await db.adHocMatch.create({
    data: {
      guestKey,
      scope: matchData.scope,
      difficulty: matchData.difficulty,
      rounds: matchData.rounds,
      showDistance: matchData.showDistance,
      seed: matchData.seed,
      routes: matchData.routes as unknown as Prisma.InputJsonValue,
    },
  });
  const session = await db.gameSession.create({
    data: {
      guestKey,
      mode: "ON_DEMAND",
      adHocMatchId: match.id,
      status: "ACTIVE",
      currentRouteIndex: 1,
    },
  });
  await db.routeSession.create({
    data: { sessionId: session.id, routeIndex: 1, status: "ACTIVE" },
  });
  return getAdHocPublicState(guestKey);
}

/**
 * Crée (ou reprend) le match à la demande d'un invité pour la config donnée.
 * - même config + match actif et !fresh → reprend le match en cours ;
 * - sinon → remplace l'ancien match actif (un seul actif à la fois, §1.5).
 */
export async function createAdHocMatch(
  guestKey: string,
  config: OnDemandConfig,
  opts: { fresh?: boolean } = {},
): Promise<PublicChallengeState> {
  const existing = await getActiveAdHocSession(guestKey);
  const sameConfig =
    existing?.adHocMatch &&
    existing.adHocMatch.scope === config.scope &&
    existing.adHocMatch.difficulty === config.difficulty &&
    existing.adHocMatch.rounds === config.rounds &&
    existing.adHocMatch.showDistance === config.showDistance;
  if (existing && sameConfig && !opts.fresh) {
    return getAdHocPublicState(guestKey);
  }

  // Rate limiting : max MAX_CREATIONS_PER_DAY créations par jour et par invité.
  const day = parisDateKey();
  const rec = creationsByGuest.get(guestKey) ?? { day, count: 0 };
  if (rec.day !== day) {
    rec.day = day;
    rec.count = 0;
  }
  if (rec.count >= MAX_CREATIONS_PER_DAY) {
    throw new GameError(
      "Trop de parties à la demande aujourd'hui — revenez demain !",
      429,
    );
  }
  rec.count++;
  creationsByGuest.set(guestKey, rec);

  // Générer les itinéraires AVANT de supprimer l'ancien match : si la
  // génération échoue (routeur indisponible…), l'erreur est renvoyée mais le
  // match en cours est CONSERVÉ au lieu de laisser l'invité sans rien.
  const routes = await generateAdHocRoutes(config);
  if (existing) await deleteAdHocSession(existing.id, existing.adHocMatchId);
  return startAdHocSession(guestKey, {
    scope: config.scope,
    difficulty: config.difficulty,
    rounds: config.rounds,
    showDistance: config.showDistance,
    seed: crypto.randomUUID(),
    routes,
  });
}

/**
 * Partie tutoriel (M6) : un match à la demande à 1 tour bâti sur le fixture
 * figé (data/fixtures/demo-journey.json) — la « partie générique » qui explique
 * comment jouer. Rejouable : reprendre si un tutoriel est déjà actif.
 */
export async function createTutorialMatch(guestKey: string): Promise<PublicChallengeState> {
  const existing = await getActiveAdHocSession(guestKey);
  if (existing?.adHocMatch?.scope === "tutorial") {
    return getAdHocPublicState(guestKey);
  }
  if (existing) await deleteAdHocSession(existing.id, existing.adHocMatchId);
  const fixture = await loadFixtureJourney();
  if (!fixture) throw new GameError("Tutoriel indisponible pour le moment", 503);
  return startAdHocSession(guestKey, {
    scope: "tutorial",
    difficulty: "normal",
    rounds: 1,
    showDistance: true,
    seed: "tutorial",
    routes: [
      {
        routeIndex: 1,
        originCityId: fixture.originCityId,
        destCityId: fixture.destCityId,
        journey: fixture.journey,
        totalDurationMin: fixture.journey.totalDurationMin,
      },
    ],
  });
}
