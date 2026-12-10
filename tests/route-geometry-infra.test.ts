// GET /api/route-geometry — tracés sur les VRAIES infrastructures (M3+).
//
//  1. Un segment qui porte déjà sa géométrie réelle (legGeometry GTFS/MOTIS
//     stockée avec le journey) est tracé TEL QUEL — voies ferrées pour un
//     train, routes pour un bus/autocar — sans appel à Overpass ni au routeur.
//  2. Sans géométrie stockée, le profil Overpass dépend du kind :
//     rail → voies ferrées (« rail »), autocar → routes (« road »),
//     transport urbain → voies urbaines + routes (« urban »).
//
// Tout est mocké (Prisma, cookies, Overpass via infraPath, routeur) : aucun réseau.

import { describe, expect, it, vi } from "vitest";
import type { NextRequest } from "next/server";

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "dm_guest" ? { value: "guest-test" } : undefined),
  }),
}));

// Manche 1 terminée ; la manche 2 (géométries cassées) est ajoutée selon le test.
let routeSessionRows: Array<{ routeIndex: number; status: string }> = [
  { routeIndex: 1, status: "WON" },
];

vi.mock("../src/lib/db.ts", () => ({
  db: {
    gameSession: {
      findUnique: async () => ({ id: "s1", currentRouteIndex: 1 }),
    },
    routeSession: {
      findMany: async () => routeSessionRows,
    },
  },
}));

// Manche 1 terminée : rail AVEC géométrie stockée, autocar et urbain SANS.
const storedGeometry: [number, number][] = [
  [49.2583, 4.0317],
  [49.1, 3.9],
  [48.8566, 2.3522],
];
const journey1 = {
  totalDurationMin: 400,
  segments: [
    {
      index: 1,
      kind: "rail",
      modeDetail: "TGV",
      lineOrCarrier: "TGV INOUI",
      durationMin: 45,
      from: "Reims",
      to: "Paris Est",
      fromCoord: [49.2583, 4.0317],
      toCoord: [48.8566, 2.3522],
      startTime: "2026-05-20T06:30:00Z",
      geometry: storedGeometry, // géométrie réelle du leg, stockée avec le journey
    },
    {
      index: 2,
      kind: "intercity_bus",
      modeDetail: "Autocar",
      lineOrCarrier: "FlixBus 791",
      durationMin: 300,
      from: "Paris",
      to: "Berlin",
      fromCoord: [48.8566, 2.3522],
      toCoord: [52.52, 13.405],
      startTime: "2026-05-20T09:00:00Z",
      // PAS de géométrie stockée → profil Overpass « road »
    },
    {
      index: 3,
      kind: "urban",
      modeDetail: "Bus",
      lineOrCarrier: "Bus 42",
      durationMin: 20,
      from: "Berlin Hbf",
      to: "Berlin centre",
      fromCoord: [52.5251, 13.4094],
      toCoord: [52.52, 13.405],
      // PAS de géométrie stockée → profil Overpass « urban »
    },
  ],
};

// Manche 2 : géométrie stockée CASSÉE (points invalides) et géométrie stockée
// qui ne correspond PAS au tronçon (extrémités à des milliers de km).
const journey2 = {
  totalDurationMin: 120,
  segments: [
    {
      index: 1,
      kind: "rail",
      modeDetail: "TER",
      lineOrCarrier: "TER",
      durationMin: 60,
      from: "Lyon",
      to: "Grenoble",
      fromCoord: [45.764, 4.8357],
      toCoord: [45.1885, 5.7245],
      geometry: [
        [45.764, 4.8357],
        [NaN, 4.9], // point invalide (polyline mal décodée)
        [999, 4.95], // latitude hors bornes
        [45.1885, 5.7245],
      ],
    },
    {
      index: 2,
      kind: "intercity_bus",
      modeDetail: "Autocar",
      lineOrCarrier: "FlixBus 791",
      durationMin: 60,
      from: "Paris",
      to: "Berlin",
      fromCoord: [48.8566, 2.3522],
      toCoord: [52.52, 13.405],
      geometry: [
        [10.0, 10.0], // extrémités à des milliers de km du tronçon : géométrie
        [11.0, 11.0], // réutilisée d'un AUTRE leg → ignorée, repli profil « road »
      ],
    },
  ],
};

vi.mock("../src/server/challenge-store.ts", () => ({
  getRoute: async (_date: unknown, slot: number) => {
    if (slot === 1) return { routeIndex: slot, journey: journey1 };
    if (slot === 2) return { routeIndex: slot, journey: journey2 };
    return null;
  },
}));

// Profils demandés à Overpass, enregistrés pour assertion.
const seenProfiles: string[] = [];

// Overpass indisponible : infraPath retombe en ligne droite (followsTracks=false).
vi.mock("../src/server/routing/rail-geometry.ts", async (importOriginal) => {
  const mod = await importOriginal<typeof import("../src/server/routing/rail-geometry.ts")>();
  return {
    ...mod,
    infraPath: async (from: [number, number], to: [number, number], profile: string) => {
      seenProfiles.push(profile);
      return { geometry: [from, to], followsTracks: false }; // simule Overpass bloqué
    },
  };
});

// Routeur MOTIS : aucun leg avec géométrie (repli final = courbe de Bézier).
vi.mock("../src/server/routing/router.ts", () => ({
  defaultRouter: () => ({ name: "transitous-mock", plan: async () => [] }),
}));

import { GET } from "../src/app/api/route-geometry/route.ts";

function reqOf(query = ""): NextRequest {
  return { nextUrl: { searchParams: new URLSearchParams(query) } } as unknown as NextRequest;
}

describe("GET /api/route-geometry — infrastructures réelles selon le mode", () => {
  it("géométrie stockée utilisée telle quelle pour le train ; « road » pour l'autocar, « urban » pour le bus de ville", async () => {
    // Un seul GET : le cache de tracés du module est par itinéraire.
    seenProfiles.length = 0;
    const res = await GET(reqOf("route=1"));
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      traces: Array<{ index: number; kind: string; followsTracks: boolean; geometry: [number, number][] }>;
    };

    // 1) Segment rail AVEC géométrie stockée : tracée telle quelle (voies
    //    réelles), sans aucun appel Overpass pour ce segment.
    const rail = json.traces.find((t) => t.index === 1)!;
    expect(rail.followsTracks).toBe(true);
    expect(rail.geometry).toEqual(storedGeometry); // la géométrie GTFS du leg, pas une ligne droite
    expect(seenProfiles).not.toContain("rail");

    // 2) Autocar et bus de ville SANS géométrie stockée : Overpass bloqué
    //    (mock) + routeur sans géométrie → repli courbe lisse…
    const coach = json.traces.find((t) => t.kind === "intercity_bus")!;
    const urban = json.traces.find((t) => t.kind === "urban")!;
    expect(coach.followsTracks).toBe(false);
    expect(urban.followsTracks).toBe(false);
    expect(coach.geometry.length).toBeGreaterThan(10); // courbe de Bézier échantillonnée
    //    …mais le BON profil d'infrastructure a été demandé pour chacun.
    expect(seenProfiles).toContain("road"); // autocar = routes
    expect(seenProfiles).toContain("urban"); // bus de ville = voies urbaines + routes
  });

  it("géométrie stockée cassée : points invalides filtrés, aucun NaN/hors bornes envoyé au client", async () => {
    routeSessionRows = [
      { routeIndex: 1, status: "WON" },
      { routeIndex: 2, status: "WON" },
    ];
    seenProfiles.length = 0;
    const res = await GET(reqOf("route=2"));
    expect(res.status).toBe(200);
    const json = (await res.json()) as {
      traces: Array<{ index: number; kind: string; followsTracks: boolean; geometry: [number, number][] }>;
    };
    expect(json.traces).toHaveLength(2);
    for (const t of json.traces) {
      for (const p of t.geometry) {
        expect(Number.isFinite(p[0])).toBe(true);
        expect(Math.abs(p[0])).toBeLessThanOrEqual(90);
        expect(Number.isFinite(p[1])).toBe(true);
        expect(Math.abs(p[1])).toBeLessThanOrEqual(180);
      }
    }
    // Le segment rail garde sa géométrie stockée, assainie (points invalides retirés).
    const rail = json.traces.find((t) => t.index === 1)!;
    expect(rail.followsTracks).toBe(true);
    expect(rail.geometry).toEqual([
      [45.764, 4.8357],
      [45.1885, 5.7245],
    ]);
    // L'autocar a une géométrie stockée qui ne correspond PAS au tronçon
    // (extrémités à ~1000 km) : elle est ignorée → repli profil « road ».
    const coach = json.traces.find((t) => t.kind === "intercity_bus")!;
    expect(seenProfiles).toContain("road");
    expect(coach.geometry).not.toEqual([
      [10.0, 10.0],
      [11.0, 11.0],
    ]);
  });
});
