// Itinéraires du jour : lecture/écriture en base, génération par TROIS
// (ROUTE_COUNT) **à l'initialisation** : ensureTodayRoutes() calcule les trois
// itinéraires du jour (ceux qui manquent) et c'est tout — plus aucune
// génération ensuite, jusqu'à relancer une partie (🎲 reroll en dev).
//
// Modes de développement (DEV_FIXTURE) :
//   - DEV_FIXTURE=true   → itinéraire 1 = fixture figé data/fixtures/demo-journey.json,
//                          itinéraires 2-3 = génération déterministe (slot) ou aléatoire ;
//   - DEV_FIXTURE=random → 3 itinéraires aléatoires (bouton 🎲 /api/dev/reroll).

import { readFileSync } from "node:fs";
import path from "node:path";
import { Prisma } from "@prisma/client";
import { db } from "../lib/db.ts";
import { challengeDateFromKey, parisDateKey } from "../lib/paris-date.ts";
import { ROUTE_COUNT } from "../lib/game-types.ts";
import type { DailyJourney, Journey } from "./routing/types.ts";
import { mergeEdgeConnections } from "./routing/cleanup.ts";
import {
  generateDailyChallenge,
  minPopulationForSlot,
  upsertDailyRoute,
} from "./daily-challenge.ts";
import { pickRandomChallenge } from "./dev-journey.ts";

export type RouteWithCities = Prisma.DailyRouteGetPayload<{
  include: { originCity: true; destinationCity: true };
}>;

/** Itinéraire `index` (1..ROUTE_COUNT) d'une date. Null : pas encore généré. */
export async function getRoute(date: Date, index: number): Promise<RouteWithCities | null> {
  return db.dailyRoute.findUnique({
    where: { challengeDate_routeIndex: { challengeDate: date, routeIndex: index } },
    include: { originCity: true, destinationCity: true },
  });
}

/** Itinéraires déjà générés pour aujourd'hui (triés par index). */
export async function getTodayRoutes(): Promise<RouteWithCities[]> {
  const date = challengeDateFromKey(parisDateKey());
  return db.dailyRoute.findMany({
    where: { challengeDate: date },
    include: { originCity: true, destinationCity: true },
    orderBy: { routeIndex: "asc" },
  });
}

/** Paires « originId>destId » déjà prises par les itinéraires du jour. */
export async function excludedPairs(date: Date): Promise<Set<string>> {
  const routes = await db.dailyRoute.findMany({
    where: { challengeDate: date },
    select: { originCityId: true, destCityId: true },
  });
  return new Set(routes.map((r) => r.originCityId + ">" + r.destCityId));
}

/* ---------- Génération des trois itinéraires à l'initialisation ---------- */

export interface SlotResult {
  slot: number;
  status: "exists" | "created" | "error";
  route: RouteWithCities | null;
}

/**
 * Garantit les ROUTE_COUNT itinéraires d'une date : ceux qui manquent sont
 * calculés maintenant. Les slots manquants sont générés EN PARALLÈLE (chaque
 * génération enchaînait auparavant plusieurs appels routeur séquentiels :
 * le 1ᵉʳ chargement du jeu attendait les trois générations bout à bout).
 *
 * Anti-doublon : deux slots générés en parallèle peuvent rarement tirer la
 * même paire (l'exclusion ne voit que la base à ce moment-là) — le slot le
 * plus élevé est alors regénéré avec les paires déjà prises. Hors doublon,
 * le résultat est identique à la génération séquentielle (graines par slot).
 */
export async function ensureRoutesForDate(date: Date, dateKey: string): Promise<SlotResult[]> {
  await db.dailyChallenge.upsert({
    where: { challengeDate: date },
    create: { challengeDate: date },
    update: {},
  });
  const existing = await db.dailyRoute.findMany({
    where: { challengeDate: date },
    include: { originCity: true, destinationCity: true },
    orderBy: { routeIndex: "asc" },
  });
  const results: SlotResult[] = existing.map((r) => ({ slot: r.routeIndex, status: "exists", route: r }));
  const missing: number[] = [];
  for (let slot = 1; slot <= ROUTE_COUNT; slot++) {
    if (!existing.some((r) => r.routeIndex === slot)) missing.push(slot);
  }
  if (missing.length > 0) {
    const generated = await Promise.all(missing.map((slot) => generateRouteForSlot(date, dateKey, slot)));
    const seen = new Set(existing.map((r) => r.originCityId + ">" + r.destCityId));
    for (let i = 0; i < missing.length; i++) {
      const slot = missing[i]!;
      let route = generated[i] ?? null;
      // Regénère en cas de paire déjà prise par un autre slot (parallélisme).
      let guard = 0;
      while (route && seen.has(route.originCityId + ">" + route.destCityId) && guard < 3) {
        guard++;
        route = await generateRouteForSlot(date, dateKey, slot);
      }
      if (route) seen.add(route.originCityId + ">" + route.destCityId);
      results.push({ slot, status: route ? "created" : "error", route });
    }
  }
  return results.sort((a, b) => a.slot - b.slot);
}

/**
 * Garantit les ROUTE_COUNT itinéraires du jour : ceux qui manquent sont
 * calculés maintenant (await). C'est le point d'entrée du chargement du
 * jeu — ensuite, plus aucune génération jusqu'à relancer une partie
 * (🎲 reroll en dev régénère les trois itinéraires).
 */
export async function ensureTodayRoutes(): Promise<RouteWithCities[]> {
  const dateKey = parisDateKey();
  const date = challengeDateFromKey(dateKey);
  const results = await ensureRoutesForDate(date, dateKey);
  return results
    .map((r) => r.route)
    .filter((r): r is RouteWithCities => r !== null);
}

/* ---------- Génération d'un slot ---------- */

/** Stocke un itinéraire (journey + villes) comme DailyRoute `slot`. */
async function storeRoute(
  date: Date,
  slot: number,
  originCityId: string,
  destCityId: string,
  journey: Journey,
): Promise<void> {
  await db.dailyChallenge.upsert({
    where: { challengeDate: date },
    create: { challengeDate: date },
    update: {},
  });
  const payload = {
    totalDurationMin: journey.totalDurationMin,
    segments: journey.segments,
  } as unknown as Prisma.InputJsonValue;
  await db.dailyRoute.upsert({
    where: { challengeDate_routeIndex: { challengeDate: date, routeIndex: slot } },
    create: {
      challengeDate: date,
      routeIndex: slot,
      originCityId,
      destCityId,
      journey: payload,
      totalDurationMin: journey.totalDurationMin,
    },
    update: {
      originCityId,
      destCityId,
      journey: payload,
      totalDurationMin: journey.totalDurationMin,
    },
  });
}

/**
 * Génère et stocke l'itinéraire `slot` du jour, en excluant les paires déjà
 * prises par les autres itinéraires. Modes : DEV_FIXTURE=random → tirage
 * aléatoire réel ; DEV_FIXTURE=true → slot 1 = fixture figé, suivants =
 * génération déterministe ; sinon génération déterministe seedée par slot.
 * Repli final : fixture figé (§6.5).
 */
export async function generateRouteForSlot(
  date: Date,
  dateKey: string,
  slot: number,
): Promise<RouteWithCities | null> {
  const mode = devFixtureMode();
  const exclude = await excludedPairs(date);

  // Difficulté échelonnée : seuil de population du couple selon le slot.
  const minPop = { minPopulation: minPopulationForSlot(slot) };
  if (mode === "random") {
    for (let i = 0; i < 6; i++) {
      const pick = await pickRandomChallenge(Math.random, minPop);
      if (!pick) break;
      if (exclude.has(pick.originCityId + ">" + pick.destCityId)) continue;
      await storeRoute(date, slot, pick.originCityId, pick.destCityId, pick.journey);
      return getRoute(date, slot);
    }
    // Dernier recours : accepter une paire déjà prise plutôt que rien.
    const pick = await pickRandomChallenge(Math.random, minPop);
    if (pick) {
      await storeRoute(date, slot, pick.originCityId, pick.destCityId, pick.journey);
      return getRoute(date, slot);
    }
    return null;
  }

  if (mode === "fixed" && slot === 1) return seedFixtureChallenge(date, slot);

  try {
    const challenge = await generateDailyChallenge(dateKey, { slot, exclude });
    await upsertDailyRoute(challenge, date);
    return getRoute(date, slot);
  } catch (err) {
    console.error(
      "génération itinéraire " + slot + " " + dateKey + " : échec, repli (aléatoire puis fixture)",
      err,
    );
    // Repli : d'abord un tirage aléatoire réel (évite de dupliquer le fixture
    // d'un autre slot), puis le fixture figé en dernier recours (§6.5).
    for (let i = 0; i < 8; i++) {
      const pick = await pickRandomChallenge(Math.random, minPop);
      if (!pick) break;
      if (exclude.has(pick.originCityId + ">" + pick.destCityId)) continue;
      await storeRoute(date, slot, pick.originCityId, pick.destCityId, pick.journey);
      return getRoute(date, slot);
    }
    return seedFixtureChallenge(date, slot);
  }
}

/* ---------- Modes fixture de développement ---------- */

export type DevFixtureMode = "fixed" | "random" | null;

/** Mode fixture de développement, d'après DEV_FIXTURE. */
export function devFixtureMode(): DevFixtureMode {
  const v = process.env.DEV_FIXTURE;
  if (v === "true") return "fixed";
  if (v === "random") return "random";
  return null;
}

/**
 * Reroll (DEV_FIXTURE=random) : régénère TROIS itinéraires aléatoires pour
 * aujourd'hui, remplace les itinéraires du jour et efface les parties du jour
 * (manches et propositions) pour pouvoir rejouer les nouveaux itinéraires.
 */
export async function rerollTodayRoutes(): Promise<RouteWithCities[]> {
  const dateKey = parisDateKey();
  const date = challengeDateFromKey(dateKey);

  // Efface parties du jour (propositions → manches → match), puis itinéraires.
  const sessions = await db.gameSession.findMany({
    where: { challengeDate: date },
    select: { id: true },
  });
  if (sessions.length > 0) {
    const routeSessions = await db.routeSession.findMany({
      where: { sessionId: { in: sessions.map((s) => s.id) } },
      select: { id: true },
    });
    if (routeSessions.length > 0) {
      await db.guess.deleteMany({
        where: { routeSessionId: { in: routeSessions.map((r) => r.id) } },
      });
    }
    await db.routeSession.deleteMany({
      where: { sessionId: { in: sessions.map((s) => s.id) } },
    });
  }
  await db.gameSession.deleteMany({ where: { challengeDate: date } });
  await db.dailyRoute.deleteMany({ where: { challengeDate: date } });

  const routes: RouteWithCities[] = [];
  const exclude = new Set<string>();
  for (let slot = 1; slot <= ROUTE_COUNT; slot++) {
    let stored: RouteWithCities | null = null;
    for (let i = 0; i < 6 && !stored; i++) {
      const pick = await pickRandomChallenge(Math.random, {
        minPopulation: minPopulationForSlot(slot),
      });
      if (!pick) break;
      if (exclude.has(pick.originCityId + ">" + pick.destCityId)) continue;
      exclude.add(pick.originCityId + ">" + pick.destCityId);
      await storeRoute(date, slot, pick.originCityId, pick.destCityId, pick.journey);
      stored = await getRoute(date, slot);
    }
    if (stored) routes.push(stored);
  }
  if (routes.length === 0) {
    console.error(
      "DEV_FIXTURE=random : aucune paire origine/destination disponible (villes en base ?).",
    );
  }
  return routes;
}

/**
 * Repli (spécification §6.5) : charge le fixture figé
 * data/fixtures/demo-journey.json comme itinéraire `slot` du jour quand la
 * génération réelle échoue — plutôt que de laisser la manche sans itinéraire.
 */
export async function fallbackToFixtureChallenge(
  date: Date,
  slot = 1,
): Promise<RouteWithCities | null> {
  return seedFixtureChallenge(date, slot);
}

export interface FixtureJourney {
  originCityId: string;
  destCityId: string;
  journey: Journey;
}

/**
 * Charge le fixture figé data/fixtures/demo-journey.json SANS le stocker
 * (réutilisé comme repli §6.5 et comme partie tutoriel M6). Tolérant : si un
 * identifiant GeoNames manque en base (cities.europe.json non régénéré,
 * homonymie), repli sur une résolution par nom de ville.
 */
export async function loadFixtureJourney(): Promise<FixtureJourney | null> {
  const fixture = JSON.parse(
    readFileSync(
      path.join(process.cwd(), "data", "fixtures", "demo-journey.json"),
      "utf8",
    ),
  ) as DailyJourney;

  const first = fixture.segments[0];
  const last = fixture.segments[fixture.segments.length - 1];
  const [origin, dest] = await Promise.all([
    resolveCity(fixture.originCityId, first?.from ?? ""),
    resolveCity(fixture.destCityId, last?.to ?? ""),
  ]);

  if (!origin || !dest) {
    console.error(
      "FIXTURE : villes du fixture introuvables en base (originCityId=" +
      fixture.originCityId +
      ", destCityId=" +
      fixture.destCityId +
      "). Lancer npm run prepare:cities && npm run data:import.",
    );
    return null;
  }
  if (!origin.hasTrainStation) {
    console.error("FIXTURE : la ville de départ n'a pas de gare (§1.1).");
    return null;
  }

  // Nettoyage des correspondances de bordure (1–2 min) aussi sur le fixture.
  const cleanedSegments = mergeEdgeConnections(fixture.segments);
  const journey: Journey = {
    totalDurationMin: cleanedSegments.reduce((a, s) => a + s.durationMin, 0),
    segments: cleanedSegments,
  };
  return { originCityId: origin.id, destCityId: dest.id, journey };
}

/**
 * Charge data/fixtures/demo-journey.json comme itinéraire `slot` du jour.
 */
async function seedFixtureChallenge(date: Date, slot: number): Promise<RouteWithCities | null> {
  const loaded = await loadFixtureJourney();
  if (!loaded) return null;
  await storeRoute(date, slot, loaded.originCityId, loaded.destCityId, loaded.journey);
  return getRoute(date, slot);
}

/** Résout une ville par id GeoNames, puis par nom (cas signalé au demo/README). */
async function resolveCity(id: string, nameHint: string) {
  const byId = await db.city.findUnique({ where: { id } });
  if (byId) return byId;
  const base = nameHint.split(/[\s-]/)[0] ?? "";
  if (!base) return null;
  return db.city.findFirst({
    where: { name: base },
    orderBy: { population: "desc" },
  });
}
