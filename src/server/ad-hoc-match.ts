// Génération des matchs À LA DEMANDE (M6, spécification §1.5) : POST /api/match
// reçoit le périmètre (scope), la difficulté et le nombre de tours choisis sur
// /a-la-demande (transmis en query string à /jouer). Seule la route 1 est
// calculée À LA CRÉATION (même planner + même vérification M2 que le quotidien)
// pour répondre vite ; les routes 2..N sont calculées EN ARRIÈRE-PLAN pendant
// la manche 1 (ad-hoc-fill.ts) puis stockées dans AdHocMatch.routes — servies
// ensuite depuis la base, jamais régénérées par joueur (§7).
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
import { parisDateKey } from "../lib/paris-date.ts";
import type { PublicChallengeState } from "../lib/game-types.ts";
import { carbonForScope, type OnDemandConfig } from "../lib/on-demand.ts";
import { loadFixtureJourney } from "./challenge-store.ts";
import {
  GameError,
  getActiveAdHocSession,
  getAdHocPublicState,
  type StoredAdHocRoute,
} from "./game-service.ts";
import {
  buildGenEnv,
  generateAdHocRoute,
  kickAdHocFill,
  ROUTE_SUBSTEPS,
} from "./ad-hoc-fill.ts";
import {
  beginProgress,
  createProgressKey,
  failProgress,
  finishProgress,
  setProgressStep,
} from "./generation-progress.ts";
import type { Router } from "./routing/router.ts";

/** Limite de créations de matchs à la demande par invité et par jour (§7). */
const MAX_CREATIONS_PER_DAY = 10;
const creationsByGuest = new Map<string, { day: string; count: number }>();

/**
 * Mutex par invité : sérialise les créations de match. Sans lui, deux
 * POST /api/match concurrents (double onglet, double-clic, double montage)
 * lisent tous deux « aucun match actif » et créent DEUX sessions ACTIVE avec
 * deux matchs différents → la session « active » bascule d'une requête à
 * l'autre et l'itinéraire affiché change en cours de partie.
 */
const createLocks = new Map<string, Promise<unknown>>();

function withGuestLock<T>(guestKey: string, fn: () => Promise<T>): Promise<T> {
  const prev = createLocks.get(guestKey) ?? Promise.resolve();
  const next = prev.then(fn, fn);
  createLocks.set(
    guestKey,
    next.then(
      () => {},
      () => {},
    ),
  );
  return next;
}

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

/** Paires seedées essayées EN PARALLÈLE (spéculatif) pour la route 1. */
export const FIRST_ROUTE_SPECULATIVE = 4;

/**
 * Génère UNIQUEMENT la route 1 du match : plusieurs paires seedées sont
 * essayées en parallèle et la première vérifiée gagne (même résultat que le
 * séquentiel, plus rapide). PAS de repli sur un itinéraire figé en cas de
 * lenteur : on préfère attendre (l'écran de chargement affiche la progression)
 * plutôt que de servir un trajet sans intérêt — échec total → GameError 503.
 *
 * Renvoie la graine utilisée : les routes 2..N seront produites par le
 * remplissage arrière-plan (ad-hoc-fill.ts) avec la même graine, donc
 * exactement les mêmes itinéraires qu'une génération d'un bloc.
 */
async function generateFirstAdHocRoute(
  config: OnDemandConfig,
  opts: { router?: Router; progressKey?: string } = {},
): Promise<{ route: StoredAdHocRoute; seed: string }> {
  const seed = crypto.randomUUID();
  const env = await buildGenEnv(config, seed, opts);
  if (opts.progressKey) setProgressStep(opts.progressKey, 1); // « préparation des données » terminée
  const route = await generateAdHocRoute(env, 1, {
    speculative: FIRST_ROUTE_SPECULATIVE,
    progressKey: opts.progressKey,
    progressBase: 1,
  });
  if (!route) {
    // Toutes les paires ont échoué (voir logs serveur : « paire rejetée » /
    // « transytous plan a échoué » — typiquement routeur injoignable depuis
    // le serveur, ou aucune paire vérifiée pour ce périmètre/difficulté).
    throw new GameError(
      "Impossible de générer un itinéraire 1 pour ce périmètre/difficulté (routeur indisponible ou aucune paire vérifiée — voir logs serveur)",
      503,
    );
  }
  return { route, seed };
}

/* ---------- Création / reprise ---------- */

/** Crée la session ON_DEMAND + la 1ʳᵉ manche du match ; renvoie l'état public et l'id du match. */
async function startAdHocSession(
  guestKey: string,
  matchData: {
    scope: string;
    difficulty: string;
    rounds: number;
    showDistance: boolean;
    carbon?: string;
    seed: string;
    routes: StoredAdHocRoute[];
  },
): Promise<{ state: PublicChallengeState; matchId: string }> {
  const match = await db.adHocMatch.create({
    data: {
      guestKey,
      scope: matchData.scope,
      difficulty: matchData.difficulty,
      rounds: matchData.rounds,
      showDistance: matchData.showDistance,
      carbon: matchData.carbon ?? "unconstrained",
      seed: matchData.seed,
      routes: matchData.routes as unknown as Prisma.InputJsonValue,
    },
  });
  const session = await db.gameSession.create({
    data: {
      guestKey,
      matchMode: "ON_DEMAND",
      adHocMatchId: match.id,
      status: "ACTIVE",
      currentRouteIndex: 1,
    },
  });
  await db.routeSession.create({
    data: { sessionId: session.id, routeIndex: 1, status: "ACTIVE" },
  });
  // Balayage défensif : une création concurrente a pu créer une autre session
  // ACTIVE entre-temps (double POST) — on ne garde que la nouvelle, sinon
  // getActiveAdHocSession pourrait renvoyer l'ancienne (itinéraire différent).
  const others = await db.gameSession.findMany({
    where: { guestKey, matchMode: "ON_DEMAND", status: "ACTIVE", id: { not: session.id } },
    select: { id: true, adHocMatchId: true },
  });
  for (const o of others) await deleteAdHocSession(o.id, o.adHocMatchId);
  return { state: await getAdHocPublicState(guestKey), matchId: match.id };
}

/**
 * Crée (ou reprend) le match à la demande d'un invité pour la config donnée.
 * - même config + match actif et !fresh → reprend le match en cours ;
 * - sinon → remplace l'ancien match actif (un seul actif à la fois, §1.5).
 */
export async function createAdHocMatch(
  guestKey: string,
  config: OnDemandConfig,
  opts: { fresh?: boolean; router?: Router } = {},
): Promise<PublicChallengeState> {
  // Sérialisé par invité : une seule création à la fois (voir withGuestLock).
  return withGuestLock(guestKey, async () => {
    const existing = await getActiveAdHocSession(guestKey);
    const sameConfig =
      existing?.adHocMatch &&
      existing.adHocMatch.scope === config.scope &&
      existing.adHocMatch.difficulty === config.difficulty &&
      existing.adHocMatch.rounds === config.rounds &&
      existing.adHocMatch.showDistance === config.showDistance &&
      (existing.adHocMatch.carbon ?? "unconstrained") ===
        carbonForScope(config.scope, config.carbon);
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

    // Génération PROGRESSIVE : seule la route 1 est calculée maintenant ; les
    // routes 2..N sont générées en arrière-plan pendant la manche 1
    // (kickAdHocFill) et stockées au fur et à mesure dans AdHocMatch.routes.
    // La génération de la route 1 a lieu AVANT de supprimer l'ancien match :
    // si elle échoue, l'erreur est renvoyée mais le match en cours est CONSERVÉ.
    // Suivi de progression pour l'écran de chargement (GET /api/match/progress).
    const progressKey = createProgressKey(guestKey);
    beginProgress(progressKey, "create", ["Préparation des données", ...ROUTE_SUBSTEPS]);
    let first: { route: StoredAdHocRoute; seed: string };
    try {
      first = await generateFirstAdHocRoute(config, { ...opts, progressKey });
      finishProgress(progressKey);
    } catch (err) {
      failProgress(progressKey, (err as Error).message);
      throw err;
    }
    const { route, seed } = first;
    if (existing) await deleteAdHocSession(existing.id, existing.adHocMatchId);
    const { state, matchId } = await startAdHocSession(guestKey, {
      scope: config.scope,
      difficulty: config.difficulty,
      rounds: config.rounds,
      showDistance: config.showDistance,
      carbon: carbonForScope(config.scope, config.carbon),
      seed,
      routes: [route],
    });
    kickAdHocFill(matchId);
    return state;
  });
}

/**
 * Partie tutoriel (M6) : un match à la demande à 1 tour bâti sur le fixture
 * figé (data/fixtures/demo-journey.json) — la « partie générique » qui explique
 * comment jouer. Rejouable : reprendre si un tutoriel est déjà actif.
 */
export async function createTutorialMatch(guestKey: string): Promise<PublicChallengeState> {
  return withGuestLock(guestKey, async () => {
    const existing = await getActiveAdHocSession(guestKey);
    if (existing?.adHocMatch?.scope === "tutorial") {
      return getAdHocPublicState(guestKey);
    }
    if (existing) await deleteAdHocSession(existing.id, existing.adHocMatchId);
    const fixture = await loadFixtureJourney();
    if (!fixture) throw new GameError("Tutoriel indisponible pour le moment", 503);
    const { state } = await startAdHocSession(guestKey, {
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
    return state;
  });
}
