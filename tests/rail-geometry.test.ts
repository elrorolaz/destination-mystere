// Graphe ferroviaire et géométries de tracé (M3) : fusion des nœuds,
// plus court chemin, simplification, arc aérien.

import { describe, expect, it, vi } from "vitest";
import {
  airArc,
  buildRailGraph,
  pathAlongWays,
  polylineKm,
  simplifyPath,
  type RawWay,
} from "../src/server/routing/rail-geometry.ts";

describe("buildRailGraph", () => {
  it("fusionne les points de géométrie partagés entre voies", () => {
    const ways: RawWay[] = [
      { id: 1, geometry: [[0, 0], [0, 1], [0, 2]] },
      { id: 2, geometry: [[0, 2], [1, 2]] },
      { id: 3, geometry: [[9, 9], [9, 8]] }, // îlot déconnecté
    ];
    const graph = buildRailGraph(ways);
    // 6 nœuds : (0,0) (0,1) (0,2) (1,2) (9,9) (9,8)
    expect(graph.nodes.size).toBe(6);
    // Le nœud partagé (0,2) a exactement deux arêtes.
    expect(graph.adj.get("0.000000|2.000000")).toHaveLength(2);
  });
});

describe("pathAlongWays", () => {
  it("choisit la voie directe plutôt que le détour", () => {
    const withDetour: RawWay[] = [
      { id: 1, geometry: [[0, 0], [0.01, 0]] },
      { id: 2, geometry: [[0.01, 0], [0.06, 0.06], [0.02, 0]] },
      { id: 3, geometry: [[0.01, 0], [0.02, 0]] },
    ];
    expect(pathAlongWays(withDetour, [0, 0], [0.02, 0])).toEqual([
      [0, 0],
      [0.01, 0],
      [0.02, 0],
    ]);
  });

  it("départ = arrivée : chemin de longueur 1", () => {
    const ways: RawWay[] = [{ id: 1, geometry: [[0, 0], [0, 1]] }];
    expect(pathAlongWays(ways, [0, 0], [0, 0])).toEqual([[0, 0]]);
  });
});

describe("simplifyPath (Douglas-Peucker)", () => {
  it("réduit une polyligne collinéaire à ses extrémités", () => {
    const points: Array<[number, number]> = [
      [0, 0],
      [0, 0.5],
      [0, 1],
      [0, 1.5],
      [0, 2],
    ];
    expect(simplifyPath(points, 0.0003)).toEqual([
      [0, 0],
      [0, 2],
    ]);
  });

  it("conserve un point qui s'écarte de la corde", () => {
    const points: Array<[number, number]> = [
      [0, 0],
      [0.5, 0.05],
      [1, 0],
    ];
    expect(simplifyPath(points, 0.0003)).toEqual(points);
  });
});

describe("airArc", () => {
  it("échantillonne un arc exact aux extrémités et bombé vers le nord", () => {
    const arc = airArc([49.0034, 2.571], [48.0663, 16.5626]);
    expect(arc).toHaveLength(49); // steps 48 → 49 points
    expect(arc[0]!).toEqual([49.0034, 2.571]);
    expect(arc[arc.length - 1]!).toEqual([48.0663, 16.5626]);
    const mid = arc[24]!;
    expect(mid[0]).toBeGreaterThan((49.0034 + 48.0663) / 2);
  });
});

describe("polylineKm", () => {
  it("un degré de latitude ≈ 111 km", () => {
    const km = polylineKm([
      [0, 0],
      [0, 1],
    ]);
    expect(km).toBeGreaterThan(110);
    expect(km).toBeLessThan(112);
  });
});

describe("smoothArc (repli lisse quand le tracé ferroviaire est indisponible)", () => {
  it("échantillonne steps+1 points entre from et to", async () => {
    const { smoothArc } = await import("../src/server/routing/rail-geometry.ts");
    const g = smoothArc([49.2583, 4.0317], [45.7640, 4.8357], 32, 0.06);
    expect(g).toHaveLength(33);
    expect(g[0]).toEqual([49.2583, 4.0317]);
    expect(g[32]).toEqual([45.7640, 4.8357]);
  });

  it("est bombée vers le nord et plus plate que l'arc aérien", async () => {
    const { smoothArc, airArc } = await import("../src/server/routing/rail-geometry.ts");
    const from: [number, number] = [48.0, 2.0];
    const to: [number, number] = [48.0, 4.0]; // corde est-ouest
    const repli = smoothArc(from, to, 32, 0.06);
    const air = airArc(from, to, 32);
    const midRepli = repli[16]!;
    const midAir = air[16]!;
    // bombée vers le nord : latitude du milieu > latitude de la corde
    expect(midRepli[0]).toBeGreaterThan(48.0);
    expect(midAir[0]).toBeGreaterThan(48.0);
    // le repli (bulge 0,06) est nettement plus plat que l'arc aérien (0,15)
    expect(midRepli[0] - 48.0).toBeLessThan((midAir[0] - 48.0) * 0.6);
  });

  it("airArc = smoothArc avec bulge 0,15 (rétrocompatible)", async () => {
    const { smoothArc, airArc } = await import("../src/server/routing/rail-geometry.ts");
    const from: [number, number] = [49.0, 2.0];
    const to: [number, number] = [41.0, 28.0];
    expect(airArc(from, to, 16)).toEqual(smoothArc(from, to, 16, 0.15));
  });
});

describe("infraPath — profil d'infrastructure (rail / urban / road) via Overpass", () => {
  it("le profil « road » interroge les ROUTES (highway) et suit la route réelle", async () => {
    const { infraPath } = await import("../src/server/routing/rail-geometry.ts");
    const queries: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        const body = String(init?.body ?? "");
        queries.push(decodeURIComponent(body.replace(/^data=/, "")));
        // Une route (highway) serpente entre les deux extrémités.
        return new Response(
          JSON.stringify({
            elements: [
              {
                type: "way",
                id: 1,
                geometry: [
                  { lat: 10.0, lon: 20.0 },
                  { lat: 10.01, lon: 20.015 }, // virage : écarté de la corde (> 30 m)
                  { lat: 10.02, lon: 20.02 },
                ],
              },
            ],
          }),
          { status: 200 },
        );
      }),
    );
    try {
      const res = await infraPath([10.0, 20.0], [10.02, 20.02], "road");
      expect(res.followsTracks).toBe(true);
      expect(res.geometry.length).toBeGreaterThanOrEqual(3); // la route à 3 points, pas une ligne droite
      expect(queries.some((q) => q.includes('["highway"]'))).toBe(true); // requête sur les routes
      expect(queries.some((q) => q.includes('["railway"~"^(rail|'))).toBe(false); // pas de voies ferrées
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("le profil « rail » n'interroge QUE les voies ferrées (une route seule ne suffit pas)", async () => {
    const { infraPath } = await import("../src/server/routing/rail-geometry.ts");
    const queries: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        const body = String(init?.body ?? "");
        queries.push(decodeURIComponent(body.replace(/^data=/, "")));
        // Le mock ne renvoie que la requête reçue : si la requête porte sur
        // les routes (highway), on renvoie une route ; sinon RIEN (pas de voie).
        if (body.includes("highway")) {
          return new Response(
            JSON.stringify({
              elements: [
                {
                  type: "way",
                  id: 1,
                  geometry: [
                    { lat: 30.0, lon: 0.0 },
                    { lat: 30.02, lon: 0.02 },
                  ],
                },
              ],
            }),
            { status: 200 },
          );
        }
        return new Response(JSON.stringify({ elements: [] }), { status: 200 });
      }),
    );
    try {
      const res = await infraPath([30.0, 0.0], [30.02, 0.02], "rail");
      expect(res.followsTracks).toBe(false); // aucune voie ferrée → repli ligne droite
      expect(res.geometry).toEqual([
        [30.0, 0.0],
        [30.02, 0.02],
      ]);
      expect(queries.every((q) => !q.includes('["highway"]'))).toBe(true); // jamais de routes en profil rail
      expect(queries.some((q) => q.includes('["railway"~'))).toBe(true);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("le profil « urban » interroge voies urbaines (tram/subway) ET routes", async () => {
    const { infraPath } = await import("../src/server/routing/rail-geometry.ts");
    const queries: string[] = [];
    vi.stubGlobal(
      "fetch",
      vi.fn(async (_url: string, init?: RequestInit) => {
        queries.push(decodeURIComponent(String(init?.body ?? "").replace(/^data=/, "")));
        return new Response(JSON.stringify({ elements: [] }), { status: 200 });
      }),
    );
    try {
      await infraPath([40.0, 5.0], [40.02, 5.02], "urban");
      const all = queries.join("\n");
      expect(all).toContain('["highway"]'); // routes (bus de ville)
      expect(all).toContain("subway|tram|light_rail"); // voies urbaines ferrées
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
