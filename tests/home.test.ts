// Résumé du match du jour pour l'écran d'accueil (GET /api/home) — M6.
// buildHomeSummary est pure : elle ne lit que des entrées déjà chargées, ne
// crée aucune session et ne déclenche aucune génération d'itinéraires, et
// ne renvoie que des statuts / scores / carrés (jamais de destination).

import { describe, expect, it } from "vitest";
import { buildHomeSummary, type HomeRouteInput } from "../src/server/home.ts";
import { ROUTE_COUNT } from "../src/lib/game-types.ts";

describe("buildHomeSummary", () => {
  it("sans session : partie non jouée, manches PENDING, score 0", () => {
    const s = buildHomeSummary("2026-06-01", null, []);
    expect(s.date).toBe("2026-06-01");
    expect(s.played).toBe(false);
    expect(s.matchFinished).toBe(false);
    expect(s.totalScore).toBe(0);
    expect(s.routes).toHaveLength(ROUTE_COUNT);
    for (const r of s.routes) {
      expect(r.status).toBe("PENDING");
      expect(r.score).toBe(0);
      expect(r.squares).toBe("");
    }
  });

  it("session ouverte mais aucun essai : played = false (la session seule ne compte pas)", () => {
    const routes: HomeRouteInput[] = [
      { routeIndex: 1, status: "ACTIVE", attemptCount: 0, score: 0, guesses: [] },
    ];
    const s = buildHomeSummary("2026-06-01", { status: "ACTIVE", totalScore: 0 }, routes);
    expect(s.played).toBe(false);
    expect(s.routes[0]?.status).toBe("ACTIVE");
    expect(s.routes[1]?.status).toBe("PENDING");
  });

  it("partie en cours : played = true, carrés des essais, manches restantes PENDING", () => {
    const routes: HomeRouteInput[] = [
      {
        routeIndex: 1,
        status: "WON",
        attemptCount: 3,
        score: 700,
        guesses: [{ correct: false }, { correct: false }, { correct: true }],
      },
      { routeIndex: 2, status: "ACTIVE", attemptCount: 1, score: 0, guesses: [{ correct: false }] },
    ];
    const s = buildHomeSummary("2026-06-01", { status: "ACTIVE", totalScore: 700 }, routes);
    expect(s.played).toBe(true);
    expect(s.matchFinished).toBe(false);
    expect(s.totalScore).toBe(700);
    expect(s.routes[0]).toMatchObject({ status: "WON", score: 700, squares: "🟥🟥🟩" });
    expect(s.routes[1]).toMatchObject({ status: "ACTIVE", squares: "🟥" });
    expect(s.routes[2]).toMatchObject({ status: "PENDING", score: 0, squares: "" });
    // (indexation sûre pour TS strict)
  });

  it("match terminé : matchFinished = true et score total servi tel quel", () => {
    const routes: HomeRouteInput[] = [1, 2, 3].map((i) => ({
      routeIndex: i,
      status: "WON",
      attemptCount: 2,
      score: i * 100,
      guesses: [{ correct: false }, { correct: true }],
    }));
    const s = buildHomeSummary("2026-06-01", { status: "DONE", totalScore: 600 }, routes);
    expect(s.played).toBe(true);
    expect(s.matchFinished).toBe(true);
    expect(s.totalScore).toBe(600);
    expect(s.routes.every((r) => r.squares === "🟥🟩")).toBe(true);
  });

  it("anti-triche : le résumé ne contient ni destination ni journey", () => {
    const routes: HomeRouteInput[] = [
      { routeIndex: 1, status: "LOST", attemptCount: 6, score: 42, guesses: Array(6).fill({ correct: false }) },
    ];
    const s = buildHomeSummary("2026-06-01", { status: "ACTIVE", totalScore: 42 }, routes);
    const json = JSON.stringify(s);
    expect(json).not.toContain("journey");
    expect(json).not.toContain("destination");
    expect(s.routes[0]?.squares).toBe("🟥🟥🟥🟥🟥🟥");
  });

  it("performance par itinéraire : WON → nombre d'essais ; LOST → distance du dernier essai ; manche en cours → jamais de distance", () => {
    const routes: HomeRouteInput[] = [
      {
        routeIndex: 1,
        status: "WON",
        attemptCount: 3,
        score: 700,
        guesses: [{ correct: false }, { correct: false }, { correct: true }],
        lastDistanceKm: 999, // non servie : trouvée
      },
      {
        routeIndex: 2,
        status: "LOST",
        attemptCount: 6,
        score: 42,
        guesses: Array(6).fill({ correct: false }),
        lastDistanceKm: 123,
      },
      {
        routeIndex: 3,
        status: "ACTIVE",
        attemptCount: 2,
        score: 0,
        guesses: [{ correct: false }, { correct: false }],
        lastDistanceKm: 555, // manche en cours : JAMAIS servie (anti-spoiler)
      },
    ];
    const s = buildHomeSummary("2026-06-01", { status: "ACTIVE", totalScore: 742 }, routes);
    expect(s.routes[0]).toMatchObject({ status: "WON", attemptCount: 3, lastDistanceKm: null });
    expect(s.routes[1]).toMatchObject({ status: "LOST", attemptCount: 6, lastDistanceKm: 123 });
    expect(s.routes[2]).toMatchObject({ status: "ACTIVE", attemptCount: 2, lastDistanceKm: null });
  });
});
