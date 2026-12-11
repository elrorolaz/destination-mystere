// Génération PROGRESSIVE des itinéraires d'un match à la demande (M6) :
// seule la route 1 est calculée à la création du match (POST /api/match répond
// vite) ; les routes 2..N sont calculées EN ARRIÈRE-PLAN pendant que le joueur
// joue la manche 1, et stockées au fur et à mesure dans AdHocMatch.routes.
//
//   - kickAdHocFill(matchId)      : déclenche le remplissage sans attendre
//                                   (garde anti-double par match en mémoire) ;
//   - ensureAdHocRoutesUpTo(id, n): attend que les routes 1..n soient stockées
//                                   (repli synchrone si l'arrière-plan n'a pas
//                                   abouti, ex. fonction serverless recyclée) —
//                                   appelé avant de passer à la manche suivante.
//
// La graine du match (AdHocMatch.seed) est réutilisée : les routes 2..N générées
// en arrière-plan sont exactement celles que l'ancienne génération « tout à la
// création » produisait (seed + "#r<slot>", paires exclues relues en base).

import { Prisma } from "@prisma/client";
import { db } from "../lib/db.ts";
import { haversineKm } from "../lib/geo/haversine.ts";
import { parisDateKey } from "../lib/paris-date.ts";
import {
  carbonForScope,
  minPopulationForDifficulty,
  type CarbonOption,
  type OnDemandConfig,
  type OnDemandDifficulty,
  type OnDemandScope,
} from "../lib/on-demand.ts";
import type { StoredAdHocRoute } from "./game-service.ts";
import { beginProgress, failProgress, finishProgress, setProgressStep } from "./generation-progress.ts";
import { getCitiesCache, type CityCache } from "./cities.ts";
import { getMajorAirports } from "./dev-journey.ts";
import { planJourney } from "./routing/planner.ts";
import { defaultRouter, type Router } from "./routing/router.ts";
import { resolveEndpoint } from "./routing/transitous.ts";
import { SCOPE_FILTERS, selectAdHocPair, type ScopeFilter } from "./scope-filters.ts";

export interface GenEnv {
  cache: CityCache;
  airports: Awaited<ReturnType<typeof getMajorAirports>>;
  router: Router;
  filter: ScopeFilter;
  minPop: number;
  /** Empreinte carbone choisie pour le match (modes autorisés). */
  carbon: CarbonOption;
  seed: string;
  dateKey: string;
  exclude: ReadonlySet<string>;
}

/** Routeur de remplacement pour les tests (sinon defaultRouter()). */
let routerOverride: Router | null = null;
/** Injecte un routeur factice pour TOUTE la génération à la demande (tests). */
export function setAdHocRouterOverride(r: Router | null): void {
  routerOverride = r;
}

/**
 * Construit l'environnement de génération pour une config (seed explicite).
 * C'est AUSSI le point d'entrée du jeu QUOTIDIEN : generateDailyChallenge
 * (daily-challenge.ts) construit ici la config dérivée de la date, avec la
 * seed = clé de date — un seul programme de génération pour les deux modes.
 */
export async function buildGenEnv(
  config: OnDemandConfig,
  seed: string,
  opts: { router?: Router; dateKey?: string; exclude?: ReadonlySet<string> } = {},
): Promise<GenEnv> {
  const cache = await getCitiesCache();
  if (!cache) throw new Error("Aucune ville en base (npm run data:import)");
  return {
    cache,
    airports: await getMajorAirports(),
    router: opts.router ?? routerOverride ?? defaultRouter(),
    filter: SCOPE_FILTERS[config.scope as OnDemandScope],
    minPop: minPopulationForDifficulty(config.difficulty as OnDemandDifficulty),
    carbon: carbonForScope(config.scope as OnDemandScope, config.carbon),
    seed,
    dateKey: opts.dateKey ?? parisDateKey(),
    exclude: opts.exclude ? new Set(opts.exclude) : new Set<string>(),
  };
}

/** Options de génération d'une route (deadline = génération « route 1 » rapide). */
export interface GenRouteOpts {
  /** Délai total max (ms) pour produire la route ; null = pas de deadline. */
  deadlineMs?: number;
  /** Timeout par appel routeur (ms). */
  callTimeoutMs?: number;
  /** Nombre de paires seedées essayées EN PARALLÈLE (mode deadline). */
  speculative?: number;
  /** Clé de suivi de progression (affichage de l'écran de chargement). */
  progressKey?: string;
  /** Index de base des étapes de cette route dans la progression globale. */
  progressBase?: number;
  /**
   * true (défaut) : après les paires seedées, repli sur un tirage aléatoire.
   * false : génération 100 % déterministe (jeu QUOTIDIEN — le repli aléatoire
   * casserait « même duo pour tous les joueurs ») ; null si tout échoue.
   */
  randomFallback?: boolean;
}

/** Sous-étapes d'une route, relatives à progressBase : 0=choix paire, 1=calcul, 2=vérif. */
export const ROUTE_SUBSTEPS = ["Choix de la paire de villes", "Calcul de l'itinéraire", "Vérification des tronçons réels"] as const;

/**
 * Planifie et vérifie la paire — utilisé par la partie À LA DEMANDE et par le
 * jeu QUOTIDIEN (generateDailyChallenge délègue ici) : un seul programme de
 * planification pour les deux modes.
 */
export async function planPair(
  env: GenEnv,
  origin: (typeof env.cache.cities)[number],
  dest: (typeof env.cache.cities)[number],
  allowAir: boolean,
  opts: { callTimeoutMs?: number; deadline?: number; onPhase?: (phase: "plan" | "air" | "verify") => void } = {},
): Promise<{ journey: StoredAdHocRoute["journey"]; totalDurationMin: number } | null> {
  // Résolutions géocodées indépendantes : en parallèle (un aller-retour de moins
  // sur le chemin critique de la génération).
  const [originEp, destEp] = await Promise.all([
    resolveEndpoint(env.router, origin, true),
    resolveEndpoint(env.router, dest, dest.hasTrainStation),
  ]);
  const planned = await planJourney(
    { ...originEp, country: origin.country },
    { ...destEp, country: dest.country },
    {
      router: env.router,
      airports: env.airports,
      dateKey: env.dateKey,
      // Empreinte carbone : "unconstrained" garde le tirage avion ;
      // "no-air" / "minimal" → itinéraire 100 % terrestre. "minimal"
      // exclut en plus tout tronçon non ferroviaire de 2 h ou plus
      // (autocar) et les bus de plus de 50 km : train + courte distance seuls.
      allowAir: allowAir && env.carbon === "unconstrained",
      excludeLongBus: env.carbon === "minimal",
      callTimeoutMs: opts.callTimeoutMs,
      deadline: opts.deadline,
      onPhase: opts.onPhase,
    },
  );
  if (!planned.verified.ok) {
    // Diagnostic : pourquoi la paire est rejetée (sinon le 503 final est opaque).
    console.error(
      "paire rejetée " + origin.name + " → " + dest.name + " : non vérifié (" +
        planned.verified.reasons.join("; ") + ")",
    );
    return null;
  }
  return { journey: planned.journey, totalDurationMin: planned.journey.totalDurationMin };
}

/** Construit la route stockée à partir d'une paire planifiée. */
function toStoredRoute(
  slot: number,
  pair: { origin: { id: string }; dest: { id: string } },
  planned: { journey: StoredAdHocRoute["journey"]; totalDurationMin: number },
): StoredAdHocRoute {
  return {
    routeIndex: slot,
    originCityId: pair.origin.id,
    destCityId: pair.dest.id,
    journey: planned.journey,
    totalDurationMin: planned.totalDurationMin,
  };
}

/**
 * Génère l'itinéraire `slot`. Sans deadline : paires seedées vérifiées une à
 * une (comportement historique), puis tirage aléatoire. AVEC deadlineMs :
 * plusieurs paires seedées sont essayées EN PARALLÈLE (spéculatif) et l'on
 * garde la première de l'ordre des essais qui réussit — même résultat que le
 * séquentiel, mais en un temps borné par la deadline (repli : null).
 */
export async function generateAdHocRoute(
  env: GenEnv,
  slot: number,
  opts: GenRouteOpts = {},
): Promise<StoredAdHocRoute | null> {
  const isRef = (id: string) => env.cache.clusters.isRef(id);
  const seedKey = env.seed + "#r" + slot;

  // Suivi de progression (écran de chargement) : sous-étapes relatives à base.
  const base = opts.progressBase ?? 0;
  const sub = (i: number) => {
    if (opts.progressKey) setProgressStep(opts.progressKey, base + i);
  };
  const onPhase = (phase: "plan" | "air" | "verify") => {
    // plan/air → étape « calcul », verify → étape « vérification ».
    sub(phase === "verify" ? 2 : 1);
  };

  const speculative = opts.speculative ?? 1;
  if (speculative > 1) {
    // Essais SPÉCULATIFS en parallèle (avec deadline optionnelle) : on garde
    // la première paire de l'ordre des essais qui réussit — même résultat que
    // le séquentiel, en un temps borné par la deadline si elle est fournie.
    const deadline = opts.deadlineMs != null ? Date.now() + opts.deadlineMs : undefined;
    const n = Math.min(speculative, 8);
    const pairs: Array<{ attempt: number; origin: (typeof env.cache.cities)[number]; dest: (typeof env.cache.cities)[number]; allowAir: boolean }> = [];
    for (let attempt = 0; attempt < n; attempt++) {
      const pair = selectAdHocPair(env.cache.cities, seedKey, env.filter, env.minPop, attempt, {
        isRef,
        exclude: env.exclude,
        carbon: env.carbon,
      });
      if (pair) pairs.push({ attempt, ...pair });
    }
    sub(0); // choix de la paire
    const allSettled = Promise.allSettled(
      pairs.map((p) =>
        planPair(env, p.origin, p.dest, p.allowAir, {
          callTimeoutMs: opts.callTimeoutMs,
          deadline,
          onPhase,
        }).then((planned) => (planned ? { p, planned } : null)),
      ),
    );
    const settled = deadline
      ? await Promise.race([
          allSettled,
          // Garde-fou dur : même si un routeur ignore le timeout, on rend la
          // main à la deadline (+petite marge).
          new Promise<null>((resolve) => setTimeout(() => resolve(null), opts.deadlineMs! + 250)),
        ])
      : await allSettled;
    if (settled === null) return null; // deadline dépassée : on rend la main
    const ok = settled
      .map((r, i) => (r.status === "fulfilled" && r.value ? { attempt: pairs[i]!.attempt, value: r.value } : null))
      .filter((x): x is { attempt: number; value: { p: (typeof pairs)[number]; planned: { journey: StoredAdHocRoute["journey"]; totalDurationMin: number } } } => x !== null)
      .sort((a, b) => a.attempt - b.attempt);
    if (ok.length > 0) {
      const first = ok[0]!;
      return toStoredRoute(slot, first.value.p, first.value.planned);
    }
    // Aucun essai spéculatif n'a abouti : on CONTINUE sur le repli aléatoire
    // ci-dessous (ne PAS rendre null ici — ce serait un 503 immédiat alors
    // que des paires aléatoires auraient pu réussir).
    console.error(
      "generateAdHocRoute slot " + slot + " : " + pairs.length + " essais spéculatifs sans succès, repli aléatoire",
    );
  }

  // 1) Paires déterministes (seed), vérifiées une à une (comme le quotidien).
  for (let attempt = 0; attempt < 8; attempt++) {
    sub(0); // choix de la paire
    const pair = selectAdHocPair(
      env.cache.cities,
      seedKey,
      env.filter,
      env.minPop,
      attempt,
      { isRef, exclude: env.exclude, carbon: env.carbon },
    );
    if (!pair) break;
    try {
      const planned = await planPair(env, pair.origin, pair.dest, pair.allowAir, { onPhase });
      if (planned) return toStoredRoute(slot, pair, planned);
    } catch (err) {
      // paire sans itinéraire : on essaie la suivante (log pour diagnostiquer).
      console.error(
        "paire rejetée " + pair.origin.name + " → " + pair.dest.name + " : " + (err as Error).message,
      );
    }
  }
  // 2) Repli : tirage aléatoire (toujours paramétré par le filtre du
  // périmètre) — désactivé pour le quotidien (randomFallback: false), où la
  // génération doit rester déterministe (seed = date).
  if (opts.randomFallback === false) return null;
  sub(0);
  const rand = Math.random;
  const origins = env.cache.cities.filter((c) => env.filter.origin(c) && isRef(c.id));
  const dests = env.cache.cities.filter(
    (c) => env.filter.destination(c) && c.population >= env.minPop && isRef(c.id),
  );
  if (origins.length === 0 || dests.length === 0) return null;
  // Pas de tirage au sort : avion dès que le périmètre l'autorise et que
  // l'empreinte carbone est « unconstrained » (le plus rapide sera retenu).
  const allowAir = env.carbon === "unconstrained" && env.filter.airAllowed;
  const minKm = env.filter.minKm(allowAir);
  const maxKm = env.filter.maxKm(allowAir);
  for (let attempt = 0; attempt < 14; attempt++) {
    const origin = origins[Math.floor(rand() * origins.length)];
    const dest = dests[Math.floor(rand() * dests.length)];
    if (!origin || !dest || dest.id === origin.id) continue;
    if (env.exclude.has(origin.id + ">" + dest.id)) continue;
    const km = haversineKm(origin.lat, origin.lng, dest.lat, dest.lng);
    if (km < minKm || km > maxKm) continue;
    try {
      const planned = await planPair(env, origin, dest, allowAir, { onPhase });
      if (planned) {
        return {
          routeIndex: slot,
          originCityId: origin.id,
          destCityId: dest.id,
          journey: planned.journey,
          totalDurationMin: planned.totalDurationMin,
        };
      }
    } catch {
      continue;
    }
  }
  return null;
}

/* ---------- Remplissage progressif d'un match ---------- */

/** Promesses de remplissage en cours, par match (anti-double). */
const fillsByMatch = new Map<string, Promise<void>>();

/** Routes actuellement stockées d'un match. */
async function storedRoutesOf(matchId: string): Promise<StoredAdHocRoute[]> {
  const match = await db.adHocMatch.findUnique({ where: { id: matchId } });
  return ((match?.routes ?? []) as unknown as StoredAdHocRoute[]) ?? [];
}

/** Ajoute la route à AdHocMatch.routes si elle n'y est pas déjà (append idempotent). */
async function appendRoute(matchId: string, route: StoredAdHocRoute): Promise<void> {
  const match = await db.adHocMatch.findUnique({ where: { id: matchId } });
  if (!match) return;
  const routes = (match.routes ?? []) as unknown as StoredAdHocRoute[];
  if (routes.some((r) => r.routeIndex === route.routeIndex)) return;
  await db.adHocMatch.update({
    where: { id: matchId },
    data: { routes: [...routes, route] as unknown as Prisma.InputJsonValue },
  });
}

/**
 * Génère et stocke les routes manquantes d'un match, de 1 à `upTo`
 * (les routes déjà présentes sont laissées telles quelles). La graine et la
 * config sont relues dans la ligne AdHocMatch : le résultat est identique à une
 * génération d'un bloc à la création.
 */
async function fillAdHocRoutes(matchId: string, upTo: number): Promise<void> {
  const match = await db.adHocMatch.findUnique({ where: { id: matchId } });
  if (!match || match.scope === "tutorial") return;
  const config: OnDemandConfig = {
    scope: match.scope as OnDemandScope,
    difficulty: match.difficulty as OnDemandDifficulty,
    rounds: match.rounds,
    showDistance: match.showDistance ?? true,
    carbon: (match.carbon as CarbonOption | undefined) ?? "unconstrained",
  };
  const env = await buildGenEnv(config, match.seed);
  const target = Math.min(upTo, config.rounds);
  const missingSlots: number[] = [];
  for (let slot = 1; slot <= target; slot++) {
    const stored = await storedRoutesOf(matchId);
    if (!stored.some((r) => r.routeIndex === slot)) missingSlots.push(slot);
  }
  if (missingSlots.length === 0) return;
  // Progression « fill » : 3 étapes par itinéraire manquant (choix / calcul / vérif).
  const steps: string[] = [];
  for (const slot of missingSlots) {
    for (const s of ROUTE_SUBSTEPS) steps.push(`Itinéraire ${slot}/${config.rounds} — ${s}`);
  }
  beginProgress(matchId, "fill", steps);
  let stepBase = 0;
  try {
    for (const slot of missingSlots) {
      const stored = await storedRoutesOf(matchId);
      env.exclude = new Set(stored.map((r) => r.originCityId + ">" + r.destCityId));
      try {
        const route = await generateAdHocRoute(env, slot, {
          progressKey: matchId,
          progressBase: stepBase,
        });
        if (route) await appendRoute(matchId, route);
      } catch (err) {
        // Une route qui échoue ne bloque pas les suivantes (repli : la manche
        // sera regénérée à la demande via ensureAdHocRoutesUpTo).
        console.error("match " + matchId + " : génération arrière-plan route " + slot + " :", err);
      }
      stepBase += ROUTE_SUBSTEPS.length;
      setProgressStep(matchId, stepBase);
    }
    finishProgress(matchId);
  } catch (err) {
    failProgress(matchId, (err as Error).message);
  }
}

/**
 * Déclenche le remplissage arrière-plan des routes manquantes du match, sans
 * attendre. Sans effet si un remplissage est déjà en cours pour ce match.
 * En environnement serverless (process recyclé), le remplissage est re-déclenché
 * à chaque lecture d'état (voir game-service) et en synchrone avant la manche
 * suivante (ensureAdHocRoutesUpTo) : aucune route n'est jamais « perdue ».
 */
export function kickAdHocFill(matchId: string): void {
  if (fillsByMatch.has(matchId)) return;
  const p = (async () => {
    const m = await db.adHocMatch.findUnique({ where: { id: matchId } });
    if (m) await fillAdHocRoutes(matchId, m.rounds);
  })().finally(() => fillsByMatch.delete(matchId));
  fillsByMatch.set(matchId, p);
  void p.catch((err) => console.error("match " + matchId + " : remplissage arrière-plan :", err));
}

/**
 * Garantit (en attendant) que les routes 1..`upTo` du match sont stockées :
 * rejoint le remplissage en cours s'il y en a un, puis génère en synchrone ce
 * qui manque encore. Appelé avant de passer à la manche `upTo`.
 */
export async function ensureAdHocRoutesUpTo(matchId: string, upTo: number): Promise<void> {
  const running = fillsByMatch.get(matchId);
  if (running) await running.catch(() => {});
  const stored = await storedRoutesOf(matchId);
  const missing = [] as number[];
  for (let slot = 1; slot <= upTo; slot++) {
    if (!stored.some((r) => r.routeIndex === slot)) missing.push(slot);
  }
  if (missing.length === 0) return;
  const match = await db.adHocMatch.findUnique({ where: { id: matchId } });
  if (!match) return;
  const p = fillAdHocRoutes(matchId, Math.max(upTo, match.rounds)).finally(() => fillsByMatch.delete(matchId));
  fillsByMatch.set(matchId, p);
  await p;
}
