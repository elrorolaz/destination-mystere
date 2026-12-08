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
import { parisDateKey, challengeDateFromKey } from "../lib/paris-date.ts";
import { ROUTE_COUNT, type HomeRouteSummary, type HomeSummary } from "../lib/game-types.ts";

/** Entrée pure d'une manche pour buildHomeSummary. */
export interface HomeRouteInput {
  routeIndex: number;
  status: string;
  attemptCount: number;
  score: number;
  guesses: { correct: boolean }[];
}

/**
 * Construit le résumé d'accueil — fonction PURE, testée : ROUTE_COUNT entrées
 * (index 1..3), une manche sans session = PENDING. « played » = au moins un
 * essai réellement joué (la session seule ne suffit pas : elle est créée dès
 * l'ouverture de /jouer, avant le premier clic).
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
    routes.push({
      index,
      status: rs ? (rs.status as HomeRouteSummary["status"]) : "PENDING",
      score: rs?.score ?? 0,
      squares: rs ? rs.guesses.map((g) => (g.correct ? "🟩" : "🟥")).join("") : "",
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
      guesses: { select: { correct: true } },
    },
  });
  return buildHomeSummary(dateKey, session, routeSessions);
}
