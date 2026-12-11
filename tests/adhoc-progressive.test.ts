// Génération PROGRESSIVE des matchs à la demande (M6) — test de perf :
// trois parties à la demande sont lancées avec des paramètres variés
// (périmètre / difficulté / nombre de manches) ; pour chacune, la création
// du match (qui ne calcule QUE la route 1) doit renvoyer la première manche
// en MOINS DE 7 SECONDES, même avec un routeur artificiellement lent — preuve
// que les routes 2..N ne sont pas attendues. Le remplissage arrière-plan doit
// ensuite stocker toutes les manches (routes 2..N calculées « pendant la
// manche 1 »).
//
// La base est remplacée par un mock en mémoire (vi.mock de src/lib/db.ts) et
// le routeur par un faux routeur lent (600 ms par appel plan) : une génération
// « tout à la création » de 3 à 5 manches dépasserait largement les 7 s.

import { describe, expect, it, vi } from "vitest";
import { haversineKm } from "../src/lib/geo/haversine.ts";
import { encodeGeohash } from "../src/lib/geo/geohash.ts";
import type { OnDemandConfig } from "../src/lib/on-demand.ts";
import type {
  Router,
  RouterItinerary,
  TransitEndpoint,
} from "../src/server/routing/transitous.ts";
import { makeItin, makeLeg } from "./helpers.ts";

/* ---------- Base en mémoire (mock de src/lib/db.ts) ---------- */

const h = vi.hoisted(() => {
  type City = {
    id: string; name: string; country: string; lat: number; lng: number;
    population: number; hasTrainStation: boolean; geohash: string;
  };
  type Match = {
    id: string; guestKey: string | null; scope: string; difficulty: string;
    rounds: number; showDistance: boolean; seed: string; routes: unknown[];
  };
  type Session = {
    id: string; guestKey: string; matchMode: string; adHocMatchId: string | null;
    status: string; currentRouteIndex: number; startedAt: Date;
  };
  type RouteSession = {
    id: string; sessionId: string; routeIndex: number; status: string;
    attemptCount: number; score: number;
  };
  const cities: City[] = [
    { id: "paris", name: "Paris", country: "FR", lat: 48.8566, lng: 2.3522, population: 2200000, hasTrainStation: true, geohash: "" },
    { id: "lyon", name: "Lyon", country: "FR", lat: 45.764, lng: 4.8357, population: 520000, hasTrainStation: true, geohash: "" },
    { id: "marseille", name: "Marseille", country: "FR", lat: 43.2965, lng: 5.3698, population: 870000, hasTrainStation: true, geohash: "" },
    { id: "lille", name: "Lille", country: "FR", lat: 50.6292, lng: 3.0573, population: 235000, hasTrainStation: true, geohash: "" },
    { id: "reims", name: "Reims", country: "FR", lat: 49.2583, lng: 4.0317, population: 155000, hasTrainStation: true, geohash: "" },
    { id: "wien", name: "Wien", country: "AT", lat: 48.2082, lng: 16.3738, population: 1900000, hasTrainStation: true, geohash: "" },
    { id: "berlin", name: "Berlin", country: "DE", lat: 52.52, lng: 13.405, population: 3700000, hasTrainStation: true, geohash: "" },
    { id: "vienne", name: "Vienne", country: "AT", lat: 48.2082, lng: 16.3738, population: 1900000, hasTrainStation: true, geohash: "" },
    { id: "madrid", name: "Madrid", country: "ES", lat: 40.4168, lng: -3.7038, population: 3300000, hasTrainStation: true, geohash: "" },
    { id: "rome", name: "Rome", country: "IT", lat: 41.9028, lng: 12.4964, population: 2800000, hasTrainStation: true, geohash: "" },
  ];
  const matches: Match[] = [];
  const sessions: Session[] = [];
  const routeSessions: RouteSession[] = [];
  let seq = 0;
  const nextId = (p: string) => p + "-" + ++seq;
  return { cities, matches, sessions, routeSessions, nextId };
});

vi.mock("../src/lib/db.ts", () => ({
  db: {
    city: {
      findMany: async () => h.cities,
      findUnique: async ({ where }: { where: { id: string } }) =>
        h.cities.find((c) => c.id === where.id) ?? null,
      findFirst: async ({ where }: { where: { name: string } }) =>
        h.cities
          .filter((c) => c.name === where.name)
          .sort((a, b) => b.population - a.population)[0] ?? null,
    },
    adHocMatch: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const m = { id: h.nextId("m"), routes: [], ...data } as unknown as (typeof h.matches)[number];
        h.matches.push(m);
        return m;
      },
      findUnique: async ({ where }: { where: { id: string } }) =>
        h.matches.find((m) => m.id === where.id) ?? null,
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const m = h.matches.find((x) => x.id === where.id);
        if (!m) throw new Error("match introuvable");
        Object.assign(m, data);
        return m;
      },
      deleteMany: async ({ where }: { where: { id?: string } }) => {
        const before = h.matches.length;
        for (let i = h.matches.length - 1; i >= 0; i--) {
          if (h.matches[i]!.id === where.id) h.matches.splice(i, 1);
        }
        return { count: before - h.matches.length };
      },
    },
    gameSession: {
      findFirst: async ({ where, include, orderBy }: { where: Record<string, unknown>; include?: { adHocMatch?: boolean }; orderBy?: unknown }) => {
        const list = h.sessions.filter(
          (x) => x.guestKey === where.guestKey && x.matchMode === where.matchMode && x.status === where.status,
        );
        const orders = Array.isArray(orderBy) ? orderBy : orderBy ? [orderBy] : [];
        for (const o of [...orders].reverse() as Array<Record<string, string>>) {
          for (const [k, dir] of Object.entries(o)) {
            list.sort((a, b) => {
              const av = (a as unknown as Record<string, unknown>)[k];
              const bv = (b as unknown as Record<string, unknown>)[k];
              const cmp =
                av instanceof Date && bv instanceof Date
                  ? av.getTime() - bv.getTime()
                  : String(av).localeCompare(String(bv));
              return dir === "desc" ? -cmp : cmp;
            });
          }
        }
        const s = list[0];
        if (!s) return null;
        return include?.adHocMatch
          ? { ...s, adHocMatch: h.matches.find((m) => m.id === s.adHocMatchId) ?? null }
          : s;
      },
      findMany: async ({ where }: { where: Record<string, unknown> & { id?: { not?: string } } }) =>
        h.sessions.filter(
          (x) =>
            (!where.guestKey || x.guestKey === where.guestKey) &&
            (!where.matchMode || x.matchMode === where.matchMode) &&
            (!where.status || x.status === where.status) &&
            (!where.id?.not || x.id !== where.id.not),
        ),
      findUnique: async ({ where }: { where: { id: string } }) =>
        h.sessions.find((s) => s.id === where.id) ?? null,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const s = { id: h.nextId("s"), startedAt: new Date(), ...data } as (typeof h.sessions)[number];
        h.sessions.push(s);
        return s;
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        const s = h.sessions.find((x) => x.id === where.id);
        if (!s) throw new Error("session introuvable");
        Object.assign(s, data);
        return s;
      },
      deleteMany: async ({ where }: { where: { id?: string } }) => {
        const before = h.sessions.length;
        for (let i = h.sessions.length - 1; i >= 0; i--) {
          if (h.sessions[i]!.id === where.id) h.sessions.splice(i, 1);
        }
        return { count: before - h.sessions.length };
      },
    },
    routeSession: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const r = { id: h.nextId("rs"), attemptCount: 0, score: 0, ...data } as (typeof h.routeSessions)[number];
        h.routeSessions.push(r);
        return r;
      },
      findUnique: async ({ where }: { where: { sessionId_routeIndex: { sessionId: string; routeIndex: number } } }) =>
        h.routeSessions.find(
          (r) => r.sessionId === where.sessionId_routeIndex.sessionId && r.routeIndex === where.sessionId_routeIndex.routeIndex,
        ) ?? null,
      findMany: async ({ where }: { where: { sessionId: string } }) =>
        h.routeSessions.filter((r) => r.sessionId === where.sessionId),
      deleteMany: async ({ where }: { where: { sessionId: string } }) => {
        const before = h.routeSessions.length;
        for (let i = h.routeSessions.length - 1; i >= 0; i--) {
          if (h.routeSessions[i]!.sessionId === where.sessionId) h.routeSessions.splice(i, 1);
        }
        return { count: before - h.routeSessions.length };
      },
    },
    guess: {
      findMany: async () => [],
      deleteMany: async () => ({ count: 0 }),
    },
  },
}));

import { createAdHocMatch } from "../src/server/ad-hoc-match.ts";
import { getActiveAdHocSession } from "../src/server/game-service.ts";
import { setAdHocRouterOverride } from "../src/server/ad-hoc-fill.ts";
import {
  buildProgressPayload,
  createProgressKey,
  getProgress,
} from "../src/server/generation-progress.ts";
import type { StoredAdHocRoute } from "../src/server/game-service.ts";

for (const c of h.cities) c.geohash = encodeGeohash(c.lat, c.lng, 7);

/* ---------- Faux routeur LENT (600 ms par appel plan) ---------- */

const DELAY_MS = 600;

class SlowFakeRouter implements Router {
  readonly name = "slow-fake";
  async plan(from: TransitEndpoint, to: TransitEndpoint): Promise<RouterItinerary[]> {
    await new Promise((r) => setTimeout(r, DELAY_MS));
    const km = haversineKm(from.lat, from.lng, to.lat, to.lng);
    const durationMin = Math.max(30, Math.round(km / 3));
    return [
      makeItin([
        makeLeg("rail", from.name, to.name, {
          lineOrCarrier: "TER",
          durationMin,
          fromCoord: [from.lat, from.lng],
          toCoord: [to.lat, to.lng],
        }),
      ]),
    ];
  }
}

/** Faux routeur indisponible : aucune réponse (échec immédiat). */
class DownRouter implements Router {
  readonly name = "down";
  async plan(): Promise<RouterItinerary[]> {
    return [];
  }
}

/* ---------- Helpers ---------- */

async function waitFor(cond: () => boolean, timeoutMs: number, label: string): Promise<void> {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > timeoutMs) throw new Error("timeout en attendant " + label);
    await new Promise((r) => setTimeout(r, 100));
  }
}

function matchOf(guestKey: string) {
  const m = h.matches.find((x) => x.guestKey === guestKey);
  if (!m) throw new Error("aucun match pour " + guestKey);
  return m;
}

const SEVEN_SECONDS = 7000;

/* ---------- Tests : 3 parties à la demande, paramètres variés ---------- */

describe("matchs à la demande — génération progressive (route 1 < 7 s)", () => {
  const configs: Array<{ label: string; guest: string; config: OnDemandConfig }> = [
    { label: "europe / facile / 3 manches", guest: "guest-europe-easy", config: { scope: "europe", difficulty: "easy", rounds: 3, showDistance: true, carbon: "unconstrained" } },
    { label: "france / normal / 4 manches", guest: "guest-france-normal", config: { scope: "france", difficulty: "normal", rounds: 4, showDistance: false, carbon: "minimal" } },
    { label: "europe / difficile / 5 manches", guest: "guest-europe-hard", config: { scope: "europe", difficulty: "hard", rounds: 5, showDistance: true, carbon: "no-air" } },
  ];

  for (const { label, guest, config } of configs) {
    it(
      label + " : la 1ʳᵉ manche est servie en moins de 7 s, le reste en arrière-plan",
      { timeout: 180_000 },
      async () => {
        setAdHocRouterOverride(new SlowFakeRouter());

        const t0 = performance.now();
        const state = await createAdHocMatch(guest, config, { router: new SlowFakeRouter() });
        const elapsed = performance.now() - t0;

        // La réponse ne contient que la manche courante, mais voit toutes les manches.
        expect(state.routeIndex).toBe(1);
        expect(state.routeCount).toBe(config.rounds);
        expect(state.routeResults).toHaveLength(config.rounds);
        expect(state.routeResults[0]!.status).toBe("ACTIVE");
        expect(state.origin).toBeTruthy();
        expect(state.totalDurationMin).toBeGreaterThan(0);
        // CRITÈRE : le premier trajet charge en moins de 7 secondes.
        expect(elapsed).toBeLessThan(SEVEN_SECONDS);

        // Suivi de progression : la phase « create » est terminée (4 étapes),
        // et le payload exposé au client connaît le match (rounds, routes prêtes).
        const createProg = getProgress(createProgressKey(guest));
        expect(createProg?.done).toBe(true);
        expect(createProg?.totalSteps).toBe(4);
        const payload = await buildProgressPayload(guest);
        expect(payload.rounds).toBe(config.rounds);
        expect(payload.routesReady).toBeGreaterThanOrEqual(1);

        // Génération progressive : à la réponse, les manches 2..N ne sont PAS
        // encore stockées (une génération synchrone les aurait toutes attendues).
        const storedAtReturn = (matchOf(guest).routes as StoredAdHocRoute[]).length;
        expect(storedAtReturn).toBeLessThan(config.rounds);

        // Pendant la manche 1, l'arrière-plan calcule et stocke le reste.
        await waitFor(
          () => (matchOf(guest).routes as StoredAdHocRoute[]).length === config.rounds,
          150_000,
          "le remplissage arrière-plan du match " + label,
        );
        const routes = matchOf(guest).routes as StoredAdHocRoute[];
        expect(routes.map((r) => r.routeIndex).sort((a, b) => a - b)).toEqual(
          Array.from({ length: config.rounds }, (_, i) => i + 1),
        );
        // Paires distinctes d'une manche à l'autre.
        const pairs = routes.map((r) => r.originCityId + ">" + r.destCityId);
        expect(new Set(pairs).size).toBe(config.rounds);
        for (const r of routes) expect(r.journey.segments.length).toBeGreaterThan(0);
      },
    );
  }

  it(
    "deux créations CONCURRENTES (double POST) → une seule session ACTIVE, lectures stables",
    { timeout: 60_000 },
    async () => {
      setAdHocRouterOverride(new SlowFakeRouter());
      const router = new SlowFakeRouter();
      const cfgA: OnDemandConfig = { scope: "europe", difficulty: "easy", rounds: 3, showDistance: true, carbon: "unconstrained" };
      const cfgB: OnDemandConfig = { scope: "france", difficulty: "normal", rounds: 4, showDistance: false, carbon: "minimal" };
      // Double POST simultané (double onglet / double clic) : avant le mutex,
      // les deux requêtes voyaient « aucun match » et créaient DEUX sessions
      // ACTIVE → l'itinéraire affiché basculait d'une requête à l'autre.
      const [s1, s2] = await Promise.all([
        createAdHocMatch("guest-race", cfgA, { router }),
        createAdHocMatch("guest-race", cfgB, { router }),
      ]);
      const active = h.sessions.filter(
        (s) => s.guestKey === "guest-race" && s.matchMode === "ON_DEMAND" && s.status === "ACTIVE",
      );
      expect(active).toHaveLength(1);
      // La session active est stable d'une lecture à l'autre.
      const a = await getActiveAdHocSession("guest-race");
      const b = await getActiveAdHocSession("guest-race");
      expect(a?.id).toBe(b?.id);
      expect(a?.id).toBe(active[0]!.id);
      // La dernière création (cfgB) a gagné : s2 correspond à la session active.
      expect(s2.date).toBe("adhoc:" + a!.adHocMatch!.id);
      expect(s2.routeCount).toBe(4);
      void s1;
    },
  );

  it(
    "routeur indisponible : PAS de repli sur un itinéraire figé → erreur 503 explicite",
    { timeout: 30_000 },
    async () => {
      setAdHocRouterOverride(new DownRouter());
      const config: OnDemandConfig = { scope: "europe", difficulty: "normal", rounds: 3, showDistance: true, carbon: "unconstrained" };
      // On préfère une attente longue (avec écran de progression) à un trajet
      // figé sans intérêt : si tout échoue, on renvoie une erreur claire.
      await expect(
        createAdHocMatch("guest-down", config, { router: new DownRouter() }),
      ).rejects.toThrow("Impossible de générer un itinéraire 1");
      // Aucun match créé : rien de figé n'a été servi.
      expect(h.matches.find((m) => m.guestKey === "guest-down")).toBeUndefined();
    },
  );
});
