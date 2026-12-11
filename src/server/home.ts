// Résumé du match du jour pour l'écran d'accueil (GET /api/home).
//
// IMPORTANT : contrairement à getPublicState (game-service), ce service ne
// crée AUCUNE session et ne déclenche AUCUNE génération d'itinéraires
// (pas d'appel à ensureTodayRoutes) — visiter l'accueil ne doit rien
// générer ni enregistrer côté serveur. Il ne fait que LIRE la session du
// jour si elle existe déjà (créée quand le joueur ouvre /jouer).
//
// Anti-triche (§7) : le résumé ne contient que des statuts, des scores et
// des carrés 🟥/🟩 — jamais de destination ni de journey.

import { db } from "../lib/db.ts";
import { haversineKm } from "../lib/geo/haversine.ts";
import { parisDateKey, challengeDateFromKey } from "../lib/paris-date.ts";
import { ROUTE_COUNT, type HomeRouteSummary, type HomeSummary } from "../lib/game-types.ts";

/** Entrée pure d'une manche pour buildHomeSummary. */
export interface HomeRouteInput {
  routeIndex: number;
  status: string;
  attemptCount: number;
  score: number;
  guesses: { correct: boolean }[];
  /**
   * Distance (km) du dernier essai à la destination, fournie par l'appelant
   * (calculée côté serveur) — servie telle quelle, et UNIQUEMENT pour une
   * manche terminée sans être trouvée (jamais pour une manche en cours).
   */
  lastDistanceKm?: number | null;
}

/**
 * Construit le résumé d'accueil — fonction PURE, testée : ROUTE_COUNT entrées
 * (index 1..3), une manche sans session = PENDING. « played » = au moins un
 * essai réellement joué (la session seule ne suffit pas : elle est créée dès
 * l'ouverture de /jouer, avant le premier clic).
 *
 * Anti-spoiler (§7) : `lastDistanceKm` n'est reprise que pour une manche
 * TERMINÉE sans succès (LOST) — l'info a déjà été révélée au joueur pendant
 * la manche ; une manche ACTIVE/PENDING ne sert jamais de distance.
 */
export function buildHomeSummary(
  dateKey: string,
  session: { status: string; totalScore: number } | null,
  routeSessions: readonly HomeRouteInput[],
): HomeSummary {
  const byIndex = new Map(routeSessions.map((r) => [r.routeIndex, r]));
  const routes: HomeRouteSummary[] = [];
  for (let index = 1; index <= ROUTE_COUNT; index++) {
    const rs = byIndex.get(index);
    const finished = rs ? rs.status !== "ACTIVE" : false;
    routes.push({
      index,
      status: rs ? (rs.status as HomeRouteSummary["status"]) : "PENDING",
      score: rs?.score ?? 0,
      squares: rs ? rs.guesses.map((g) => (g.correct ? "🟩" : "🟥")).join("") : "",
      attemptCount: rs?.attemptCount ?? 0,
      // Uniquement manche terminée ET perdue : sinon null (jamais de distance
      // pour une manche en cours — anti-spoiler).
      lastDistanceKm: finished && rs && rs.status === "LOST" ? (rs.lastDistanceKm ?? null) : null,
    });
  }
  const played = routeSessions.some((r) => r.attemptCount > 0 || r.status !== "ACTIVE");
  return {
    date: dateKey,
    played,
    matchFinished: session?.status === "DONE",
    totalScore: session?.totalScore ?? 0,
    routes,
  };
}

/**
 * Résumé du match du jour pour cet invité (lecture seule). Sans cookie invité
 * ou sans session : la partie n'a pas été commencée.
 */
export async function getHomeSummary(guestKey: string | undefined): Promise<HomeSummary> {
  const dateKey = parisDateKey();
  if (!guestKey) return buildHomeSummary(dateKey, null, []);
  const challengeDate = challengeDateFromKey(dateKey);
  const session = await db.gameSession.findUnique({
    where: { guestKey_challengeDate: { guestKey, challengeDate } },
    select: { id: true, status: true, totalScore: true },
  });
  if (!session) return buildHomeSummary(dateKey, null, []);
  const routeSessions = await db.routeSession.findMany({
    where: { sessionId: session.id },
    orderBy: { routeIndex: "asc" },
    select: {
      routeIndex: true,
      status: true,
      attemptCount: true,
      score: true,
      guesses: {
        orderBy: { attemptNumber: "asc" },
        select: { correct: true, snappedCityId: true },
      },
    },
  });
  // Distance du dernier essai au but, pour les manches PERDUES uniquement :
  // coordonnées de la destination de l'itinéraire + ville snappée du dernier
  // essai (même calcul que l'état public de la manche, game-service).
  const lostIdx = routeSessions
    .map((r, i) => (r.status === "LOST" ? i : -1))
    .filter((i) => i >= 0);
  const inputs: HomeRouteInput[] = routeSessions.map((r) => ({
    routeIndex: r.routeIndex,
    status: r.status,
    attemptCount: r.attemptCount,
    score: r.score,
    guesses: r.guesses.map((g) => ({ correct: g.correct })),
  }));
  if (lostIdx.length > 0) {
    const dailyRoutes = await db.dailyRoute.findMany({
      where: { challengeDate },
      select: { routeIndex: true, destinationCity: { select: { lat: true, lng: true } } },
    });
    const destByRoute = new Map(dailyRoutes.map((r) => [r.routeIndex, r.destinationCity]));
    const snappedIds = routeSessions
      .filter((r) => r.status === "LOST")
      .map((r) => r.guesses[r.guesses.length - 1]?.snappedCityId)
      .filter((id): id is string => !!id);
    const cities = await db.city.findMany({
      where: { id: { in: snappedIds } },
      select: { id: true, lat: true, lng: true },
    });
    const cityById = new Map(cities.map((c) => [c.id, c]));
    for (const i of lostIdx) {
      const rs = routeSessions[i]!;
      const lastGuess = rs.guesses[rs.guesses.length - 1];
      const dest = destByRoute.get(rs.routeIndex);
      const snapped = lastGuess ? cityById.get(lastGuess.snappedCityId) : undefined;
      if (dest && snapped) {
        inputs[i]!.lastDistanceKm = Math.round(haversineKm(snapped.lat, snapped.lng, dest.lat, dest.lng));
      }
    }
  }
  return buildHomeSummary(dateKey, session, inputs);
}
