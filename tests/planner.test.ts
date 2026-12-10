// Planner M2 (routeur réel + vérification) — routeur factice, pas de réseau.

import { describe, expect, it, vi } from "vitest";
import { haversineKm } from "../src/lib/geo/haversine.ts";
import { LONG_BUS_MIN_KM, LONG_LEG_MIN_MIN, hasLongBusLeg, hasLongDistanceLeg, planJourney } from "../src/server/routing/planner.ts";
import type { AirportPick } from "../src/server/routing/flights.ts";
import { FakeRouter, makeItin, makeLeg } from "./helpers.ts";

const paris = { name: "Paris", lat: 48.8566, lng: 2.3522 };
const reims = { name: "Reims", lat: 49.2583, lng: 4.0317 };
const vienna = { name: "Vienne", lat: 48.2082, lng: 16.3738 };

const airports: AirportPick[] = [
  { iata: "CDG", name: "Paris CDG", city: "Paris", lat: 49.0097, lng: 2.5479, hubPopulation: 2200000 },
  { iata: "VIE", name: "Vienne", city: "Vienne", lat: 48.1103, lng: 16.5697, hubPopulation: 1900000 },
];

/** Routeur factice générique : un TER direct entre les deux points, durée donnée. */
function routerWith(directMin: number, accessMin = 30) {
  return new FakeRouter((from, to) => {
    const a = [from.lat, from.lng] as [number, number];
    const b = [to.lat, to.lng] as [number, number];
    // « accès aéroport » = trajet court (< 100 km), sinon trajet direct long.
    const isAccess = haversineKm(from.lat, from.lng, to.lat, to.lng) < 100;
    return [
      makeItin([
        makeLeg("rail", from.name, to.name, {
          lineOrCarrier: "TER",
          durationMin: isAccess ? accessMin : directMin,
          fromCoord: a,
          toCoord: b,
        }),
      ]),
    ];
  });
}

describe("planJourney — sélection et vérification", () => {
  it("trajet court (Paris → Reims) : le direct rail est retenu et vérifié", async () => {
    const planned = await planJourney(paris, reims, {
      router: routerWith(60),
      airports,
      dateKey: "2026-11-23",
      timeIso: "2026-11-23T07:00:00Z",
    });
    expect(planned.source).toBe("fake");
    expect(planned.journey.segments.some((s) => s.kind === "air")).toBe(false);
    expect(planned.verified.ok).toBe(true);
    expect(planned.journey.totalDurationMin).toBe(
      planned.journey.segments.reduce((a, s) => a + s.durationMin, 0),
    );
  });

  it("long trajet (Paris → Vienne) : le candidat avion gagne quand il est plus rapide", async () => {
    // direct 480 min ; accès aéroports 30 min chacun + vol ~113 min + 60 min de marge.
    const planned = await planJourney(paris, vienna, {
      router: routerWith(480, 30),
      airports,
      dateKey: "2026-11-23",
      timeIso: "2026-11-23T07:00:00Z",
    });
    const air = planned.journey.segments.find((s) => s.kind === "air");
    expect(air).toBeDefined();
    expect(air!.from).toBe("Paris (CDG)");
    expect(air!.to).toBe("Vienne (VIE)");
    expect(planned.journey.totalDurationMin).toBeLessThan(480);
    expect(planned.verified.ok).toBe(true);
  });

  it("si le direct est plus rapide que l'avion, l'avion n'est pas retenu", async () => {
    const planned = await planJourney(paris, vienna, {
      router: routerWith(150, 30), // direct 150 min < accès+vol
      airports,
      dateKey: "2026-11-23",
      timeIso: "2026-11-23T07:00:00Z",
    });
    expect(planned.journey.segments.some((s) => s.kind === "air")).toBe(false);
  });

  it("routeur sans aucun itinéraire → erreur (pas de génération synthétique)", async () => {
    const empty = new FakeRouter(() => []);
    await expect(
      planJourney(paris, reims, { router: empty, airports, dateKey: "2026-11-23", timeIso: "2026-11-23T07:00:00Z" }),
    ).rejects.toThrow("aucun itinéraire réaliste");
  });

  it("un itinéraire non vérifiable est marqué (verified.ok = false)", async () => {
    // Le planner voit un TER Paris → Reims (1er appel), mais la vérification
    // re-joue le leg et le routeur répond alors une AUTRE ligne : le leg
    // annoncé n'existe pas à cet horaire → rejet.
    let calls = 0;
    const flip = new FakeRouter((from, to) => {
      calls++;
      const line = calls === 1 ? "TER" : "TGV INOUI";
      return [makeItin([makeLeg("rail", from.name, to.name, { lineOrCarrier: line, durationMin: 60, fromCoord: [from.lat, from.lng], toCoord: [to.lat, to.lng] })])];
    });
    const planned = await planJourney(paris, reims, { router: flip, airports, dateKey: "2026-11-23", timeIso: "2026-11-23T07:00:00Z" });
    expect(planned.verified.ok).toBe(false);
    expect(planned.verified.reasons.some((r) => r.includes("aucune ligne réelle"))).toBe(true);
  });

  it("DISABLE_ROUTE_VERIFY=1 : la vérification du tracé est court-circuitée (code conservé)", async () => {
    // Routeur qui échouerait la vérification (ligne différente au re-jeu) :
    // avec le flag, aucune vérification n'est lancée → verified.ok = true.
    vi.stubEnv("DISABLE_ROUTE_VERIFY", "1");
    try {
      let calls = 0;
      const flip = new FakeRouter((from, to) => {
        calls++;
        const line = calls === 1 ? "TER" : "AUTRE LIGNE";
        return [makeItin([makeLeg("rail", from.name, to.name, { lineOrCarrier: line, durationMin: 60, fromCoord: [from.lat, from.lng], toCoord: [to.lat, to.lng] })])];
      });
      const planned = await planJourney(paris, reims, { router: flip, airports, dateKey: "2026-11-23", timeIso: "2026-11-23T07:00:00Z" });
      expect(planned.verified.ok).toBe(true);
      expect(calls).toBe(1); // aucun re-jeu de vérification
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("sans le flag, la vérification a bien lieu", async () => {
    vi.stubEnv("DISABLE_ROUTE_VERIFY", "0");
    try {
      let calls = 0;
      const flip = new FakeRouter((from, to) => {
        calls++;
        const line = calls === 1 ? "TER" : "AUTRE LIGNE";
        return [makeItin([makeLeg("rail", from.name, to.name, { lineOrCarrier: line, durationMin: 60, fromCoord: [from.lat, from.lng], toCoord: [to.lat, to.lng] })])];
      });
      const planned = await planJourney(paris, reims, { router: flip, airports, dateKey: "2026-11-23", timeIso: "2026-11-23T07:00:00Z" });
      expect(planned.verified.ok).toBe(false);
      expect(calls).toBeGreaterThan(1);
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it("l'optimalité réutilise le plan direct du planner (pas de re-jeu)", async () => {
    // 1er appel (planner) lent, suivants rapides : si la vérification re-jouait
    // l'optimalité, elle conclurait « sous-optimal » ; avec directItineraries
    // elle compare contre ce que le planner a déjà vu → vérifié.
    let calls = 0;
    const flip = new FakeRouter((from, to) => {
      calls++;
      const min = calls === 1 ? 300 : 60;
      return [makeItin([makeLeg("rail", from.name, to.name, { lineOrCarrier: "TER", durationMin: min, fromCoord: [from.lat, from.lng], toCoord: [to.lat, to.lng] })])];
    });
    const planned = await planJourney(paris, reims, { router: flip, airports, dateKey: "2026-11-23", timeIso: "2026-11-23T07:00:00Z" });
    expect(planned.verified.ok).toBe(true);
  });
});

describe("planJourney — candidat avion (départ → aéroport A → vol A→B → aéroport B → arrivée)", () => {
  const brest = { name: "Brest", country: "FR", lat: 48.3904, lng: -4.4861 };
  const strasbourg = { name: "Strasbourg", country: "FR", lat: 48.5734, lng: 7.7521 };

  it("France → France, même long : JAMAIS d'avion (100 % rail)", async () => {
    // Brest → Strasbourg ≈ 850 km ≥ 600 : le candidat avion ne doit même pas
    // être construit quand les deux pays sont identiques.
    const planned = await planJourney(brest, strasbourg, {
      router: routerWith(400),
      airports,
      dateKey: "2026-11-23",
      timeIso: "2026-11-23T07:00:00Z",
    });
    expect(planned.journey.segments.some((s) => s.kind === "air")).toBe(false);
  });

  it("le trajet avion concatène : accès A (routeur) + vol + accès B (routeur)", async () => {
    const planned = await planJourney(paris, vienna, {
      router: routerWith(480, 30),
      airports,
      dateKey: "2026-11-23",
      timeIso: "2026-11-23T07:00:00Z",
    });
    const segs = planned.journey.segments;
    const airIdx = segs.findIndex((s) => s.kind === "air");
    expect(airIdx).toBeGreaterThan(0); // un tronçon au sol AVANT le vol
    expect(airIdx).toBeLessThan(segs.length - 1); // et un tronçon APRÈS
    expect(segs[airIdx]!.from).toBe("Paris (CDG)");
    expect(segs[airIdx]!.to).toBe("Vienne (VIE)");
    // Les accès aéroports sont des legs du routeur (nommés d'après les villes).
    expect(segs[0]!.from).toBe("Paris");
    expect(segs[segs.length - 1]!.to).toBe("Vienne");
    // Chaînage : le leg avant le vol arrive à l'aéroport A.
    expect(segs[airIdx - 1]!.toCoord).toEqual(segs[airIdx]!.fromCoord);
    expect(planned.verified.ok).toBe(true);
  });

  it("compagnie aérienne selon le pays de destination (VIE → Austrian Airlines)", async () => {
    const planned = await planJourney(
      { ...paris, country: "FR" },
      { ...vienna, country: "AT" },
      { router: routerWith(480, 30), airports, dateKey: "2026-11-23", timeIso: "2026-11-23T07:00:00Z" },
    );
    const air = planned.journey.segments.find((s) => s.kind === "air");
    expect(air).toBeDefined();
    expect(air!.lineOrCarrier).toBe("Austrian Airlines");
  });
});

describe("planJourney — allowAir=false (itinéraire 100 % terrestre, 40 % des tirages)", () => {
  it("long trajet Paris → Vienne sans avion : aucun segment air, le direct rail est retenu", async () => {
    const planned = await planJourney(paris, vienna, {
      router: routerWith(480, 30),
      airports,
      dateKey: "2026-11-23",
      timeIso: "2026-11-23T07:00:00Z",
      allowAir: false,
    });
    expect(planned.journey.segments.some((s) => s.kind === "air")).toBe(false);
    expect(planned.verified.ok).toBe(true);
  });

  it("allowAir=true (défaut) : le candidat avion est construit sur un long trajet", async () => {
    const planned = await planJourney(paris, vienna, {
      router: routerWith(480, 30),
      airports,
      dateKey: "2026-11-23",
      timeIso: "2026-11-23T07:00:00Z",
    });
    expect(planned.journey.segments.some((s) => s.kind === "air")).toBe(true);
  });
});

describe("planJourney — empreinte carbone (excludeLongBus)", () => {
  it("hasLongBusLeg : un leg BUS > LONG_BUS_MIN_KM à vol d'oiseau = bus longue distance", () => {
    const longBus = makeItin([
      makeLeg("urban", "Paris", "Reims", {
        mode: "BUS",
        lineOrCarrier: "FlixBus",
        fromCoord: [48.8566, 2.3522],
        toCoord: [49.2583, 4.0317], // ~130 km > 50 km
        durationMin: 120,
      }),
    ]);
    expect(hasLongBusLeg(longBus)).toBe(true);
    // Bus de ville (quelques centaines de mètres) : PAS longue distance.
    const cityBus = makeItin([
      makeLeg("urban", "Gare", "Centre", {
        mode: "BUS",
        lineOrCarrier: "Bus de ville",
        fromCoord: [48.85, 2.35],
        toCoord: [48.855, 2.355],
        durationMin: 10,
      }),
    ]);
    expect(hasLongBusLeg(cityBus)).toBe(false);
    // Un long trajet en train n'est pas un bus longue distance.
    const rail = makeItin([
      makeLeg("rail", "Paris", "Reims", {
        fromCoord: [48.8566, 2.3522],
        toCoord: [49.2583, 4.0317],
        durationMin: 60,
      }),
    ]);
    expect(hasLongBusLeg(rail)).toBe(false);
    expect(LONG_BUS_MIN_KM).toBeGreaterThan(0);
  });

  it("excludeLongBus=true : le bus longue distance rapide est écarté au profit du rail plus lent", async () => {
    // Le routeur propose deux directs : un bus longue distance (90 min) et un
    // TER (150 min). Sans contrainte, le bus gagne (plus rapide) ; avec
    // excludeLongBus, le rail est retenu.
    const both = new FakeRouter((from, to) => {
      const a = [from.lat, from.lng] as [number, number];
      const b = [to.lat, to.lng] as [number, number];
      return [
        makeItin([makeLeg("urban", from.name, to.name, { mode: "BUS", lineOrCarrier: "FlixBus", durationMin: 90, fromCoord: a, toCoord: b })]),
        makeItin([makeLeg("rail", from.name, to.name, { lineOrCarrier: "TER", durationMin: 150, fromCoord: a, toCoord: b })]),
      ];
    });
    const base = { router: both, airports, dateKey: "2026-11-23", timeIso: "2026-11-23T07:00:00Z" };
    const isLongBus = (s: { kind: string; lineOrCarrier: string }) =>
      s.kind === "urban" && s.lineOrCarrier === "FlixBus";

    const unconstrained = await planJourney(paris, reims, base);
    expect(unconstrained.journey.segments.some(isLongBus)).toBe(true);

    const minimal = await planJourney(paris, reims, { ...base, excludeLongBus: true });
    expect(minimal.journey.segments.some(isLongBus)).toBe(false);
    expect(minimal.journey.segments.some((s) => s.kind === "rail")).toBe(true);
    expect(minimal.verified.ok).toBe(true);
  });

  it("excludeLongBus=true : un bus de ville reste autorisé", async () => {
    // Unique itinéraire : bus de ville (court) puis rail — aucun leg > 50 km en bus.
    const cityBusOnly = new FakeRouter((from, to) => {
      const a = [from.lat, from.lng] as [number, number];
      const b = [to.lat, to.lng] as [number, number];
      return [
        makeItin([
          makeLeg("urban", from.name, from.name + " (centre)", { mode: "BUS", lineOrCarrier: "Bus de ville", durationMin: 10, fromCoord: a, toCoord: [a[0] + 0.005, a[1] + 0.005] }),
          makeLeg("rail", from.name + " (centre)", to.name, { lineOrCarrier: "TER", durationMin: 60, fromCoord: [a[0] + 0.005, a[1] + 0.005], toCoord: b }),
        ]),
      ];
    });
    const planned = await planJourney(paris, reims, {
      router: cityBusOnly,
      airports,
      dateKey: "2026-11-23",
      timeIso: "2026-11-23T07:00:00Z",
      excludeLongBus: true,
    });
    expect(planned.journey.segments.some((s) => s.kind === "urban" && s.lineOrCarrier === "Bus de ville")).toBe(true);
    expect(planned.verified.ok).toBe(true);
  });
});

describe("planJourney — empreinte minimale : aucun tronçon non ferroviaire de 2 h ou plus", () => {
  it("hasLongDistanceLeg : un FlixBus de 5 h est longue distance, un train de 10 h non", () => {
    const flix5h = makeItin([
      makeLeg("urban", "Paris", "Berlin", {
        mode: "BUS",
        lineOrCarrier: "FlixBus",
        fromCoord: [48.8566, 2.3522],
        toCoord: [52.52, 13.405], // ~880 km
        durationMin: 300, // 5 h
      }),
    ]);
    expect(hasLongDistanceLeg(flix5h)).toBe(true);

    // Même durée en bus mais distance à vol d'oiseau < 50 km : la DURÉE tranche (≥ 2 h).
    const slowBus = makeItin([
      makeLeg("urban", "A", "B", {
        mode: "BUS",
        lineOrCarrier: "FlixBus",
        fromCoord: [48.85, 2.35],
        toCoord: [48.9, 2.4], // ~7 km
        durationMin: 300,
      }),
    ]);
    expect(hasLongDistanceLeg(slowBus)).toBe(true);

    // Un long trajet en TRAIN (10 h) n'est PAS longue distance : traverser l'Europe en train reste possible.
    const longTrain = makeItin([
      makeLeg("rail", "Paris", "Budapest", {
        fromCoord: [48.8566, 2.3522],
        toCoord: [47.4979, 19.0402],
        durationMin: 600,
      }),
    ]);
    expect(hasLongDistanceLeg(longTrain)).toBe(false);

    // Bus de ville (< 2 h, courte distance) : autorisé.
    const cityBus = makeItin([
      makeLeg("urban", "Gare", "Centre", {
        mode: "BUS",
        fromCoord: [48.85, 2.35],
        toCoord: [48.855, 2.355],
        durationMin: 30,
      }),
    ]);
    expect(hasLongDistanceLeg(cityBus)).toBe(false);
    expect(LONG_LEG_MIN_MIN).toBe(120); // 2 h
  });

  it("excludeLongBus=true : un FlixBus de 5 h n'est JAMAIS retenu, même seul candidat", async () => {
    // Routeur qui ne propose QUE le bus de 5 h (300 min) : en empreinte
    // minimale, aucun itinéraire n'est retenu → erreur (paire réessayée).
    const onlyFlix = new FakeRouter((from, to) => [
      makeItin([
        makeLeg("urban", from.name, to.name, {
          mode: "BUS",
          lineOrCarrier: "FlixBus",
          durationMin: 300,
          fromCoord: [from.lat, from.lng],
          toCoord: [to.lat, to.lng],
        }),
      ]),
    ]);
    await expect(
      planJourney(paris, reims, {
        router: onlyFlix,
        airports,
        dateKey: "2026-11-23",
        timeIso: "2026-11-23T07:00:00Z",
        excludeLongBus: true,
        allowAir: false,
      }),
    ).rejects.toThrow("aucun itinéraire réaliste");

    // Sans la contrainte, le même bus est retenu (comportement « sans contraintes »).
    const unconstrained = await planJourney(paris, reims, {
      router: onlyFlix,
      airports,
      dateKey: "2026-11-23",
      timeIso: "2026-11-23T07:00:00Z",
      allowAir: false,
    });
    expect(unconstrained.journey.segments.some((s) => s.lineOrCarrier === "FlixBus")).toBe(true);
  });

  it("excludeLongBus=true : un long trajet 100 % train (10 h) est retenu (traverser l'Europe en train)", async () => {
    const longTrain = new FakeRouter((from, to) => {
      const a = [from.lat, from.lng] as [number, number];
      const b = [to.lat, to.lng] as [number, number];
      return [
        makeItin([makeLeg("rail", from.name, to.name, { lineOrCarrier: "TGV", durationMin: 600, fromCoord: a, toCoord: b })]),
        // Le routeur propose AUSSI un FlixBus plus rapide : il doit être écarté.
        makeItin([makeLeg("urban", from.name, to.name, { mode: "BUS", lineOrCarrier: "FlixBus", durationMin: 300, fromCoord: a, toCoord: b })]),
      ];
    });
    const planned = await planJourney(paris, vienna, {
      router: longTrain,
      airports,
      dateKey: "2026-11-23",
      timeIso: "2026-11-23T07:00:00Z",
      allowAir: false,
      excludeLongBus: true,
    });
    expect(planned.journey.segments.some((s) => s.kind === "rail")).toBe(true);
    expect(planned.journey.segments.some((s) => s.lineOrCarrier === "FlixBus")).toBe(false);
    expect(planned.journey.totalDurationMin).toBe(600);
    expect(planned.verified.ok).toBe(true);
  });
});
