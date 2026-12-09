// Optimisations de la génération (branche perf) — routeur factice, pas de réseau :
//   - mapWithConcurrency : ordre préservé, concurrence limitée ;
//   - verifyJourney : legs rejoués en parallèle, plan direct réutilisé
//     (directItineraries), startTime malformé toléré ;
//   - planner : un itinéraire SANS leg n'est jamais retenu comme accès aéroport ;
//   - TransitousRouter : géocodage mémoïsé (un seul appel HTTP par texte).

import { describe, expect, it, vi } from "vitest";
import { mapWithConcurrency } from "../src/server/routing/parallel.ts";
import { planJourney } from "../src/server/routing/planner.ts";
import { generateAdHocRoute, type GenEnv } from "../src/server/ad-hoc-fill.ts";
import { SCOPE_FILTERS } from "../src/server/scope-filters.ts";
import { TransitousRouter, type Router } from "../src/server/routing/transitous.ts";
import { verifyJourney } from "../src/server/routing/verify.ts";
import type { Journey } from "../src/server/routing/types.ts";
import type { AirportPick } from "../src/server/routing/flights.ts";
import type { RouterItinerary, TransitEndpoint } from "../src/server/routing/transitous.ts";
import { FakeRouter, makeItin, makeLeg } from "./helpers.ts";

const paris = { name: "Paris", lat: 48.8566, lng: 2.3522 };
const reims = { name: "Reims", lat: 49.2583, lng: 4.0317 };
const airports: AirportPick[] = [
  { iata: "CDG", name: "Paris CDG", city: "Paris", lat: 49.0097, lng: 2.5479, hubPopulation: 2200000 },
];

function journeyParisReims(): Journey {
  return {
    totalDurationMin: 60,
    segments: [
      {
        index: 1,
        kind: "rail",
        modeDetail: "TER",
        lineOrCarrier: "TER",
        durationMin: 60,
        from: "Paris",
        to: "Reims",
        fromCoord: [48.8566, 2.3522],
        toCoord: [49.2583, 4.0317],
        startTime: "2026-11-23T07:00:00Z",
      },
    ],
  };
}

/** Faux routeur qui compte ses appels plan(). */
function countingRouter(handler: (from: TransitEndpoint, to: TransitEndpoint) => RouterItinerary[]) {
  let calls = 0;
  const router = new FakeRouter((from, to) => {
    calls++;
    return handler(from, to);
  });
  return { router, getCalls: () => calls };
}

describe("mapWithConcurrency", () => {
  it("préserve l'ordre des résultats", async () => {
    const out = await mapWithConcurrency([5, 4, 3, 2, 1], 2, async (n) => {
      await new Promise((r) => setTimeout(r, n * 5));
      return n * 10;
    });
    expect(out).toEqual([50, 40, 30, 20, 10]);
  });

  it("limite la concurrence", async () => {
    let active = 0;
    let maxActive = 0;
    await mapWithConcurrency([1, 2, 3, 4, 5, 6], 2, async () => {
      active++;
      maxActive = Math.max(maxActive, active);
      await new Promise((r) => setTimeout(r, 10));
      active--;
    });
    expect(maxActive).toBe(2);
  });

  it("accepte une liste vide", async () => {
    expect(await mapWithConcurrency([], 4, async () => 1)).toEqual([]);
  });
});

describe("verifyJourney — performances et robustesse", () => {
  const ter = (from: TransitEndpoint, to: TransitEndpoint) => [
    makeItin([
      makeLeg("rail", from.name, to.name, {
        lineOrCarrier: "TER",
        durationMin: 60,
        fromCoord: [from.lat, from.lng],
        toCoord: [to.lat, to.lng],
      }),
    ]),
  ];

  it("réutilise directItineraries pour l'optimalité (aucun appel plan en plus)", async () => {
    const { router, getCalls } = countingRouter(ter);
    const before = getCalls();
    const report = await verifyJourney(
      journeyParisReims(),
      { origin: paris, dest: reims },
      router,
      "2026-11-23T07:00:00Z",
      airports,
      { directItineraries: ter(paris, reims) },
    );
    expect(report.ok).toBe(true);
    // 1 seul appel : le re-jeu du leg. Sans directItineraries, un 2ᵉ appel
    // serait fait pour l'optimalité.
    expect(getCalls() - before).toBe(1);
  });

  it("sans directItineraries, refait bien l'appel d'optimalité", async () => {
    const { router, getCalls } = countingRouter(ter);
    const before = getCalls();
    const report = await verifyJourney(journeyParisReims(), { origin: paris, dest: reims }, router, "2026-11-23T07:00:00Z", airports);
    expect(report.ok).toBe(true);
    expect(getCalls() - before).toBe(2);
  });

  it("un startTime malformé ne fait pas planter la vérification", async () => {
    const { router } = countingRouter(ter);
    const j = journeyParisReims();
    j.segments[0]!.startTime = "pas-une-date";
    const report = await verifyJourney(j, { origin: paris, dest: reims }, router, "2026-11-23T07:00:00Z", airports);
    expect(report.ok).toBe(true);
  });

  it("les motifs de rejet restent ordonnés par segment quand les legs sont vérifiés en parallèle", async () => {
    // Aucun leg ne correspond : tous les segments sont rejetés, dans l'ordre.
    const empty = new FakeRouter(() => []);
    const j: Journey = {
      totalDurationMin: 120,
      segments: [
        { index: 1, kind: "rail", modeDetail: "TER", lineOrCarrier: "TER", durationMin: 60, from: "A", to: "B", fromCoord: [48.85, 2.35], toCoord: [49.0, 3.0], startTime: "2026-11-23T07:00:00Z" },
        { index: 2, kind: "rail", modeDetail: "TER", lineOrCarrier: "TER", durationMin: 60, from: "B", to: "C", fromCoord: [49.0, 3.0], toCoord: [49.25, 4.03], startTime: "2026-11-23T08:00:00Z" },
      ],
    };
    const report = await verifyJourney(j, { origin: paris, dest: reims }, empty, "2026-11-23T07:00:00Z", airports, {
      directItineraries: [],
    });
    expect(report.ok).toBe(false);
    const legReasons = report.reasons.filter((r) => r.includes("aucune ligne réelle"));
    expect(legReasons).toHaveLength(2);
    expect(legReasons[0]).toContain("segment 1");
    expect(legReasons[1]).toContain("segment 2");
  });
});

describe("planJourney — garde-fou itinéraire sans leg", () => {
  it("un itinéraire sans aucun leg provoque une erreur (pas de navette depuis [0,0])", async () => {
    const empty = new FakeRouter(() => [makeItin([])]);
    await expect(
      planJourney(paris, reims, { router: empty, airports, dateKey: "2026-11-23", timeIso: "2026-11-23T07:00:00Z", verify: false }),
    ).rejects.toThrow("aucun itinéraire réaliste");
  });

  it("un accès aéroport sans leg est ignoré : pas de candidat avion fantôme", async () => {
    const vienna = { name: "Vienne", country: "AT", lat: 48.2082, lng: 16.3738 };
    const parisFR = { name: "Paris", country: "FR", lat: 48.8566, lng: 2.3522 };
    const vie = { iata: "VIE", name: "Vienne", city: "Vienne", lat: 48.1103, lng: 16.5697, hubPopulation: 1900000 };
    // Trajets longs = direct 480 min ; accès aéroport (trajet court) = itinéraire VIDE.
    const router = new FakeRouter((from, to) => {
      const isAccess = Math.abs(from.lat - to.lat) + Math.abs(from.lng - to.lng) < 1;
      if (isAccess) return [makeItin([])];
      return [
        makeItin([
          makeLeg("rail", from.name, to.name, {
            lineOrCarrier: "TER",
            durationMin: 480,
            fromCoord: [from.lat, from.lng],
            toCoord: [to.lat, to.lng],
          }),
        ]),
      ];
    });
    const planned = await planJourney(parisFR, vienna, {
      router,
      airports: [airports[0]!, vie],
      dateKey: "2026-11-23",
      timeIso: "2026-11-23T07:00:00Z",
    });
    // L'accès aéroport étant absurde (sans leg), le candidat avion n'est pas
    // construit : on retombe sur le direct, sans segment fantôme [0,0].
    expect(planned.journey.segments.some((s) => s.kind === "air")).toBe(false);
    expect(planned.journey.segments.every((s) => s.fromCoord?.[0] !== 0 || s.fromCoord?.[1] !== 0)).toBe(true);
    expect(planned.verified.ok).toBe(true);
  });
});

describe("TransitousRouter — géocodage mémoïsé", () => {
  it("deux appels geocode identiques ne font qu'un seul appel HTTP", async () => {
    const fetchMock = vi.fn(async () => ({
      ok: true,
      json: async () => [{ name: "Paris", lat: 48.8566, lon: 2.3522, type: "PLACE" }],
    }));
    vi.stubGlobal("fetch", fetchMock);
    try {
      const router = new TransitousRouter("https://example.test");
      const a = await router.geocode("Paris", true);
      const b = await router.geocode("Paris", true);
      const c = await router.geocodeAll("Paris");
      expect(a).toEqual(b);
      expect(c).toHaveLength(1);
      expect(fetchMock).toHaveBeenCalledTimes(1);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("un échec transitoire n'est PAS mis en cache (pas de cache négatif)", async () => {
    let fail = true;
    const fetchMock = vi.fn(async () => {
      if (fail) throw new Error("réseau coupé");
      return {
        ok: true,
        json: async () => [{ name: "Paris", lat: 48.8566, lon: 2.3522, type: "PLACE" }],
      };
    });
    vi.stubGlobal("fetch", fetchMock);
    try {
      const router = new TransitousRouter("https://example.test");
      expect(await router.geocodeAll("Paris")).toEqual([]); // échec
      fail = false;
      const hits = await router.geocodeAll("Paris"); // même texte : nouvel essai
      expect(hits).toHaveLength(1);
      expect(fetchMock).toHaveBeenCalledTimes(2);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});

describe("generateAdHocRoute — repli aléatoire après essais spéculatifs", () => {
  it("si les essais spéculatifs échouent, le tirage aléatoire est quand même tenté", async () => {
    // Routeur en panne : toutes les paires échouent. Le nombre d'appels plan
    // doit dépasser les 4 essais spéculatifs → le repli aléatoire a tourné.
    let calls = 0;
    const down: Router = {
      name: "down",
      plan: async () => {
        calls++;
        return [];
      },
    };
    const cities = [
      { id: "paris", name: "Paris", country: "FR", lat: 48.8566, lng: 2.3522, population: 2200000, hasTrainStation: true, geohash: "u09" },
      { id: "berlin", name: "Berlin", country: "DE", lat: 52.52, lng: 13.405, population: 3700000, hasTrainStation: true, geohash: "u33" },
    ] as never[];
    const env = {
      cache: { cities, clusters: { isRef: () => true } },
      airports: [],
      router: down,
      filter: SCOPE_FILTERS.europe,
      minPop: 0,
      seed: "test-seed",
      dateKey: "2026-11-23",
      exclude: new Set<string>(),
    } as unknown as GenEnv;
    const route = await generateAdHocRoute(env, 1, { speculative: 4 });
    expect(route).toBeNull();
    expect(calls).toBeGreaterThan(4); // 4 spéculatifs + repli aléatoire
  });
});
