// Matchs à N manches (M6) : multiplicateurs échelonnés de ×1 à ×2 sur
// routeCount manches, état public d'un match de 5 manches, et helpers de
// configuration (difficulté → seuil, paramètre tutoriel).

import { describe, expect, it } from "vitest";
import { buildPublicState, type MatchRouteInput } from "../src/server/game-service.ts";
import { routeScoreMultiplier, applyRouteMultiplier } from "../src/server/scoring.ts";
import {
  hasOnDemandParams,
  isTutorialParam,
  minPopulationForDifficulty,
} from "../src/lib/on-demand.ts";
import type { Journey } from "../src/server/routing/types.ts";

const journey: Journey = {
  totalDurationMin: 300,
  segments: [
    {
      index: 1,
      kind: "rail",
      modeDetail: "TGV",
      lineOrCarrier: "TGV inOui",
      durationMin: 300,
      from: "Reims",
      to: "Vienne",
    },
  ],
};

function routeInput(index: number, session: MatchRouteInput["session"] = null): MatchRouteInput {
  return {
    index,
    route: {
      routeIndex: index,
      journey,
      totalDurationMin: 300,
      originCity: { id: "1", name: "Reims", country: "FR", lat: 49.25, lng: 4.03 },
      destinationCity: { id: "2", name: "Vienne", country: "AT", lat: 48.2, lng: 16.37 },
      originCityId: "1",
      destCityId: "2",
    },
    session,
    guesses: [],
  };
}

describe("routeScoreMultiplier échelonné sur N manches", () => {
  it("3 manches = le quotidien historique (×1 / ×1,5 / ×2)", () => {
    expect(routeScoreMultiplier(1, 3)).toBe(1);
    expect(routeScoreMultiplier(2, 3)).toBe(1.5);
    expect(routeScoreMultiplier(3, 3)).toBe(2);
    expect(routeScoreMultiplier(99, 3)).toBe(2); // borné
  });
  it("5 manches : ×1 → ×2 linéaire", () => {
    expect(routeScoreMultiplier(1, 5)).toBe(1);
    expect(routeScoreMultiplier(2, 5)).toBe(1.25);
    expect(routeScoreMultiplier(3, 5)).toBe(1.5);
    expect(routeScoreMultiplier(4, 5)).toBe(1.75);
    expect(routeScoreMultiplier(5, 5)).toBe(2);
  });
  it("4 manches et 1 manche (tutoriel)", () => {
    expect(routeScoreMultiplier(1, 4)).toBe(1);
    expect(routeScoreMultiplier(4, 4)).toBe(2);
    expect(routeScoreMultiplier(1, 1)).toBe(1);
  });
  it("applyRouteMultiplier applique le multiplicateur du match", () => {
    expect(applyRouteMultiplier(700, 3, 3)).toBe(1400);
    expect(applyRouteMultiplier(700, 5, 5)).toBe(1400);
    expect(applyRouteMultiplier(700, 3, 5)).toBe(1050);
  });
});

describe("buildPublicState avec un match de 5 manches (routeCount = routes.length)", () => {
  it("5 manches PENDING : routeCount 5, match non terminé", () => {
    const routes = [1, 2, 3, 4, 5].map((i) => routeInput(i));
    const s = buildPublicState("adhoc:test", routes, 1, {
      destFloor: () => 20000,
      multiplier: (i) => routeScoreMultiplier(i, 5),
    });
    expect(s.routeCount).toBe(5);
    expect(s.matchFinished).toBe(false);
    expect(s.routeResults).toHaveLength(5);
    expect(s.routeResults.every((r) => r.status === "PENDING" && r.destMinPopulation === 20000)).toBe(
      true,
    );
    expect(s.routeMultiplier).toBe(1);
    expect(s.destMinPopulation).toBe(20000);
  });

  it("match de 5 manches terminé : matchFinished, total = somme des manches", () => {
    const routes = [1, 2, 3, 4, 5].map((i) =>
      routeInput(i, { status: "WON", attemptCount: 2, score: i * 100 }),
    );
    const s = buildPublicState("adhoc:test", routes, 5, {
      multiplier: (i) => routeScoreMultiplier(i, 5),
    });
    expect(s.matchFinished).toBe(true);
    expect(s.totalScore).toBe(1500);
    // Anti-triche : manches terminées → destination révélée, manches en cours non.
    expect(s.destination?.name).toBe("Vienne");
  });

  it("anti-triche : une manche ACTIVE ne révèle ni destination ni journey", () => {
    const routes = [routeInput(1, { status: "ACTIVE", attemptCount: 1, score: 0 }), routeInput(2)];
    const s = buildPublicState("adhoc:test2", routes, 1, { multiplier: (i) => routeScoreMultiplier(i, 2) });
    expect(s.status).toBe("ACTIVE");
    expect(s.destination).toBeNull();
    expect(s.journey).toBeNull();
    expect(s.routeResults[1]?.status).toBe("PENDING");
    expect(s.routeResults[1]?.destination).toBeNull();
  });

  it("showDistance=false (paramètre de partie) : aucun km, mais la bande floue servie", () => {
    // Guess à Berlin (52,10) → Vienne (48.2,16.37) : ~620 km. Europe :
    // ≥500 → "lointain" ; France (seuils /2) : ≥500 → "tres-lointain".
    const guesses = [{ attemptNumber: 1, snappedCity: { id: "9", name: "Berlin", country: "DE", lat: 52, lng: 10 }, correct: false }];
    const routes: MatchRouteInput[] = [
      { ...routeInput(1, { status: "LOST", attemptCount: 6, score: 0 }), guesses },
    ];
    const s = buildPublicState("adhoc:test3", routes, 1, {
      showDistance: false,
      scope: "france",
      multiplier: (i) => routeScoreMultiplier(i, 1),
    });
    expect(s.showDistance).toBe(false);
    expect(s.matchScope).toBe("france");
    expect(s.guesses[0]?.distanceKm).toBeNull(); // jamais de kilométrage
    expect(s.guesses[0]?.distanceBand?.key).toBe("tres-lointain"); // ~620 km ≥ 500 (seuil FR)
    expect(s.routeResults[0]?.lastDistanceKm).toBeNull();
    expect(s.routeResults[0]?.lastBand?.key).toBe("tres-lointain");

    // Même guess, périmètre europe : ~620 km ≥ 500 → "lointain".
    const sEu = buildPublicState("adhoc:test3eu", routes, 1, {
      showDistance: false,
      scope: "europe",
      multiplier: (i) => routeScoreMultiplier(i, 1),
    });
    expect(sEu.guesses[0]?.distanceBand?.key).toBe("lointain");
  });

  it("showDistance=true (défaut, quotidien) : la distance est servie, pas de bande", () => {
    const guesses = [{ attemptNumber: 1, snappedCity: { id: "9", name: "Berlin", country: "DE", lat: 52, lng: 10 }, correct: false }];
    const routes: MatchRouteInput[] = [
      { ...routeInput(1, { status: "ACTIVE", attemptCount: 1, score: 0 }), guesses },
    ];
    const s = buildPublicState("adhoc:test4", routes, 1);
    expect(s.showDistance).toBe(true);
    expect(s.matchScope).toBeNull();
    expect(typeof s.guesses[0]?.distanceKm).toBe("number");
    expect(s.guesses[0]?.distanceBand).toBeNull();
  });
});

describe("helpers de config à la demande", () => {
  it("minPopulationForDifficulty = mêmes seuils que le quotidien", () => {
    expect(minPopulationForDifficulty("easy")).toBe(50000);
    expect(minPopulationForDifficulty("normal")).toBe(20000);
    expect(minPopulationForDifficulty("hard")).toBe(0);
  });
  it("paramètre tutoriel et présence de params à la demande", () => {
    expect(isTutorialParam({ tutoriel: "1" })).toBe(true);
    expect(isTutorialParam({ tutoriel: "0" })).toBe(false);
    expect(isTutorialParam({})).toBe(false);
    expect(hasOnDemandParams({ scope: "france" })).toBe(true);
    expect(hasOnDemandParams({ tutoriel: "1" })).toBe(true);
    expect(hasOnDemandParams({})).toBe(false);
  });
});
