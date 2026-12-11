// Génération quotidienne du défi (M2, spécification §6) — UN SEUL PROGRAMME :
// le défi QUOTIDIEN est une partie à la demande dont la configuration est
// dérivée de la date : périmètre « europe », ROUTE_COUNT itinéraires de
// difficulté croissante (le paramètre `difficulty` : easy → normal → hard),
// empreinte carbone tirée au sort à chaque itinéraire (« sans contraintes » /
// « empreinte minimale »), distance au but affichée.
//
// La sélection des villes, le filtrage par périmètre, le choix des modes de
// transport et la planification passent par le MÊME code que la partie à la
// demande (scope-filters.ts + ad-hoc-fill.ts + routing/planner.ts) : toute
// modification du jeu à la demande s'applique donc automatiquement au
// quotidien, dès lors qu'il s'agit de la même configuration.
//
//   1. sélection DÉTERMINISTE du duo de villes — PRNG seedé par la clé de
//      date AAAA-MM-JJ (Europe/Paris) : même duo pour tous, rejouable (§6.2) ;
//   2. planification de l'itinéraire par le planner partagé, puis vérifiée
//      (M2) — en « sans contraintes », un itinéraire en avion est calculé et
//      retenu s'il est plus rapide ; en « empreinte minimale », aucun avion
//      ni autocar longue distance ;
//   3. stockage dans DailyRoute (upsert, une ligne par (date, routeIndex)).

import { Prisma } from "@prisma/client";
import { db } from "../lib/db.ts";
import { ROUTE_COUNT } from "../lib/game-types.ts";
import {
  difficultyForSlot,
  minPopulationForDifficulty,
  type CarbonOption,
  type OnDemandConfig,
} from "../lib/on-demand.ts";
import type { DailyJourney, Journey } from "./routing/types.ts";
import type { Router } from "./routing/router.ts";
import { prngFromDateKey } from "./prng.ts";
import { buildGenEnv, generateAdHocRoute } from "./ad-hoc-fill.ts";

// Bornes de distance des périmètres (définies avec les ScopeFilter).
export {
  MAX_KM_EU,
  MAX_KM_EU_TRAIN,
  MAX_KM_FR,
  MIN_KM_EU_AIR,
  MIN_KM_EU_TRAIN,
  MIN_KM_FR,
} from "./scope-filters.ts";

/**
 * Probabilité qu'un itinéraire du jour soit tiré en « empreinte minimale »
 * (100 % terrestre sans autocar longue distance) plutôt qu'en
 * « sans contraintes » (tous modes, avion compris) : 40 %.
 */
export const MINIMAL_CARBON_PROBABILITY = 0.4;

/**
 * Seuil de population de la DESTINATION pour le slot de l'itinéraire dans la
 * journée — n'est que le paramètre `difficulty` de la config : la difficulté
 * échelonnée du quotidien passe par la même table que la partie à la demande
 * (minPopulationForDifficulty), pas par une seconde table.
 */
export function minPopulationForSlot(slot: number): number {
  return minPopulationForDifficulty(difficultyForSlot(slot));
}

/**
 * Empreinte carbone tirée au sort pour l'itinéraire `slot` d'une date —
 * fonction PURE et déterministe (PRNG seedé par « date#r<slot> », la même
 * graine que la sélection de la paire) : « minimal » avec
 * MINIMAL_CARBON_PROBABILITY, sinon « unconstrained ».
 */
export function dailyCarbonForSlot(dateKey: string, slot = 1): CarbonOption {
  const seedKey = dateKey + "#r" + slot;
  const rng = prngFromDateKey(seedKey);
  return rng() < MINIMAL_CARBON_PROBABILITY ? "minimal" : "unconstrained";
}

/**
 * La configuration de partie à la demande que représente le défi quotidien
 * pour l'itinéraire `slot` de la date `dateKey` : périmètre Europe, 3
 * manches, distance affichée, difficulté échelonnée, empreinte carbone tirée
 * au sort. C'est la config qu'un joueur obtiendrait en lançant à la demande
 * scope=europe + cette difficulté + ce carbon.
 */
export function dailyConfigForSlot(dateKey: string, slot = 1): OnDemandConfig {
  return {
    scope: "europe",
    difficulty: difficultyForSlot(slot),
    rounds: ROUTE_COUNT,
    showDistance: true,
    carbon: dailyCarbonForSlot(dateKey, slot),
  };
}

export interface GeneratedChallenge extends DailyJourney {
  /** Empreinte carbone tirée au sort pour cet itinéraire. */
  carbon: CarbonOption;
  /** true en « sans contraintes » : l'avion est envisagé (retenu s'il est plus rapide). */
  allowAir: boolean;
  /** Slot de l'itinéraire dans la journée (1..ROUTE_COUNT). */
  routeIndex: number;
}

export interface GenerateOptions {
  router?: Router;
  /**
   * Slot de l'itinéraire dans la journée (1..ROUTE_COUNT) : la graine du PRNG
   * devient « date#r<slot> », afin que chaque itinéraire du jour soit
   * déterministe ET distinct des autres.
   */
  slot?: number;
  /** Paires déjà prises par les autres itinéraires du même jour. */
  exclude?: ReadonlySet<string>;
}

/**
 * Génère (sans stocker) le défi d'une date : délègue ENTIÈREMENT à la
 * génération à la demande (buildGenEnv + generateAdHocRoute, seed = date) avec
 * la config quotidienne dérivée de la date — paires seedées déterministes
 * vérifiées une à une (pas de repli aléatoire : même duo pour tous les
 * joueurs), itinéraire calculé par le routeur RÉEL puis VÉRIFIÉ (M2).
 * Lance une erreur si aucune paire n'est vérifiée — l'appelant bascule alors
 * sur le repli (fixture).
 */
export async function generateDailyChallenge(
  dateKey: string,
  opts: GenerateOptions = {},
): Promise<GeneratedChallenge> {
  const slot = opts.slot ?? 1;
  const config = dailyConfigForSlot(dateKey, slot);
  const env = await buildGenEnv(config, dateKey, {
    router: opts.router,
    dateKey,
    exclude: opts.exclude,
  });
  const route = await generateAdHocRoute(env, slot, { randomFallback: false });
  if (!route) {
    throw new Error(
      "Aucune paire vérifiée pour " + dateKey + " (slot " + slot + ", carbon " + config.carbon + ")",
    );
  }
  return {
    challengeDate: dateKey,
    originCityId: route.originCityId,
    destCityId: route.destCityId,
    totalDurationMin: route.totalDurationMin,
    segments: route.journey.segments,
    carbon: config.carbon,
    allowAir: config.carbon === "unconstrained",
    routeIndex: slot,
  };
}

/**
 * Upsert d'un itinéraire du jour en base : une ligne DailyRoute par
 * (date, routeIndex), la ligne DailyChallenge (calendrier) étant créée au
 * besoin (§6.4).
 */
export async function upsertDailyRoute(
  challenge: DailyJourney & { routeIndex?: number },
  date: Date,
): Promise<void> {
  const routeIndex = challenge.routeIndex ?? 1;
  const journeyPayload = {
    totalDurationMin: challenge.totalDurationMin,
    segments: challenge.segments,
  } as unknown as Prisma.InputJsonValue;
  await db.dailyChallenge.upsert({
    where: { challengeDate: date },
    create: { challengeDate: date },
    update: {},
  });
  await db.dailyRoute.upsert({
    where: { challengeDate_routeIndex: { challengeDate: date, routeIndex } },
    create: {
      challengeDate: date,
      routeIndex,
      originCityId: challenge.originCityId,
      destCityId: challenge.destCityId,
      journey: journeyPayload,
      totalDurationMin: challenge.totalDurationMin,
    },
    update: {
      originCityId: challenge.originCityId,
      destCityId: challenge.destCityId,
      journey: journeyPayload,
      totalDurationMin: challenge.totalDurationMin,
    },
  });
}

/** Le journey tel que stocké (pour tests / debug). */
export function journeyOf(challenge: DailyJourney): Journey {
  return { totalDurationMin: challenge.totalDurationMin, segments: challenge.segments };
}
