// Filtrage des villes PAR PÉRIMÈTRE (M6) : chaque périmètre (scope) de partie
// à la demande est décrit par un ScopeFilter — prédicats sur le départ et la
// destination, tirage avion autorisé ou non, bornes de distance. La sélection
// de paire (selectAdHocPair) ne connaît QUE le filtre reçu : ajouter un nouveau
// périmètre = ajouter une entrée dans SCOPE_FILTERS, sans toucher au reste.

import { haversineKm } from "../lib/geo/haversine.ts";
import type { CityRecord } from "../lib/geo/types.ts";
import type { CarbonOption, OnDemandScope } from "../lib/on-demand.ts";
import { pick, prngFromDateKey } from "./prng.ts";

/** Bornes de distance des tirages (km orthodromiques), par périmètre. */
export const MIN_KM_FR = 100;
export const MAX_KM_FR = 900;
/** Europe 100 % train (sans avion) : trajets atteignables en rail. */
export const MIN_KM_EU_TRAIN = 250;
export const MAX_KM_EU_TRAIN = 1000;
/** Europe avec avion : assez loin pour justifier un vol. */
export const MIN_KM_EU_AIR = 600;
export const MAX_KM_EU = 1800;

/**
 * Population minimale du DÉPART (incluse) : la ville de départ doit appartenir
 * au corpus des « villes possibles » (mêmes grandes villes que les
 * destinations faciles, ≥ 50 000 hab.), par cohérence — quel que soit le
 * périmètre et quel que soit le mode de jeu (quotidien compris : même filtre,
 * même programme). Le seuil de difficulté, lui, ne filtre QUE la destination.
 */
export const MIN_ORIGIN_POPULATION = 50000;

/** Prédicat commun de ville de DÉPART : France + gare + population minimale. */
export function isOriginCity(c: CityRecord): boolean {
  return c.country === "FR" && c.hasTrainStation && c.population >= MIN_ORIGIN_POPULATION;
}

/** Décrit un périmètre de partie à la demande. */
export interface ScopeFilter {
  /** Libellé affiché. */
  label: string;
  /** Prédicat sur la ville de DÉPART (ex. France + gare + ≥ 50 000 hab.). */
  origin: (c: CityRecord) => boolean;
  /** Prédicat sur la ville de DESTINATION (hors seuil de population, appliqué à part). */
  destination: (c: CityRecord) => boolean;
  /**
   * Avion POSSIBLE dans ce périmètre (décision déterministe, hors empreinte
   * carbone) : le trajet utilisera l'avion dès qu'il est plus rapide que le
   * terrestre. Le jeu QUOTIDIEN tire son empreinte carbone à chaque
   * itinéraire (« sans contraintes » / « empreinte minimale », voir
   * dailyCarbonForSlot dans daily-challenge.ts) — ce tirage n'a lieu ici
   * que pour le quotidien ; à la demande, c'est le paramètre `carbon`.
   */
  airAllowed: boolean;
  /** Borne min de distance (km) selon que l'avion est autorisé. */
  minKm: (allowAir: boolean) => number;
  /** Borne max de distance (km) selon que l'avion est autorisé. */
  maxKm: (allowAir: boolean) => number;
  /**
   * Pays des villes ÉLIGIBLES comme destination (filtre carte + snap) :
   * "FR" pour un périmètre France, null = aucune restriction de pays.
   */
  destCountry: string | null;
}

/**
 * Les périmètres connus. « europe » = départ France (gare) → destination
 * Europe hors France, avion possible dès qu'il est plus rapide (à la
 * demande : selon l'empreinte carbone choisie ; au quotidien : selon le
 * tirage « sans contraintes » / « empreinte minimale » de l'itinéraire).
 * « france » = départ et arrivée en France, 100 % rail.
 */
export const SCOPE_FILTERS: Record<OnDemandScope, ScopeFilter> = {
  europe: {
    label: "Europe",
    origin: isOriginCity,
    destination: (c) => c.country !== "FR",
    airAllowed: true, // l'avion sera retenu dès qu'il est plus rapide
    minKm: (allowAir) => (allowAir ? MIN_KM_EU_AIR : MIN_KM_EU_TRAIN),
    maxKm: (allowAir) => (allowAir ? MAX_KM_EU : MAX_KM_EU_TRAIN),
    destCountry: null, // Europe : pas de restriction de pays sur la carte
  },
  france: {
    label: "France & train",
    origin: isOriginCity,
    destination: (c) => c.country === "FR",
    airAllowed: false, // 100 % rail : jamais d'avion
    minKm: () => MIN_KM_FR,
    maxKm: () => MAX_KM_FR,
    destCountry: "FR", // seules les villes françaises sont affichées/cliquables
  },
};

/** Pays des villes éligibles pour un périmètre (null = aucune restriction). */
export function destCountryForScope(scope: OnDemandScope): string | null {
  return SCOPE_FILTERS[scope].destCountry;
}

export interface AdHocPair {
  origin: CityRecord;
  dest: CityRecord;
  allowAir: boolean;
}

export interface SelectAdHocOptions {
  /** Restreint aux villes de référence de cluster (affichées/cliquables). */
  isRef?: (cityId: string) => boolean;
  /** Paires « originId>destId » déjà prises (itinéraires distincts du match). */
  exclude?: ReadonlySet<string>;
  /**
   * Empreinte carbone choisie : "unconstrained" autorise le tirage avion ;
   * "no-air" et "minimal" interdisent l'avion (jamais de vol). « minimal »
   * exclut en outre tout tronçon non ferroviaire de 2 h ou plus (autocar).
   */
  carbon?: CarbonOption;
}

/**
 * Sélection d'une paire pour un match à la demande — fonction PURE, testée :
 * le périmètre n'intervient QUE via `filter` (ScopeFilter). Le seuil de
 * population (`minPopulation`, selon la difficulté choisie) ne filtre QUE la
 * destination ; le DÉPART a son propre seuil fixe (MIN_ORIGIN_POPULATION,
 * dans le prédicat `filter.origin`). PRNG seedé par `seedKey` (+ attempt) :
 * reproductible.
 */
export function selectAdHocPair(
  cities: readonly CityRecord[],
  seedKey: string,
  filter: ScopeFilter,
  minPopulation: number,
  attempt = 0,
  opts: SelectAdHocOptions = {},
): AdHocPair | null {
  const onlyRefs = (c: CityRecord): boolean => !opts.isRef || opts.isRef(c.id);
  const rng = prngFromDateKey(attempt === 0 ? seedKey : seedKey + "#" + attempt);
  const origins = cities.filter((c) => filter.origin(c) && onlyRefs(c));
  if (origins.length === 0) return null;
  const dests = cities.filter(
    (c) => filter.destination(c) && c.population >= minPopulation && onlyRefs(c),
  );
  if (dests.length === 0) return null;

  // Avion autorisé si le périmètre le permet ET si l'empreinte carbone est
  // « unconstrained » (seul mode avec avion) : décision déterministe, sans
  // tirage au sort (le tirage « sans contraintes » / « empreinte minimale »
  // est fait en amont, dans la config — quotidien : dailyCarbonForSlot).
  // « no-air » et « minimal » restent 100 % terrestres.
  const allowAir = (opts.carbon ?? "unconstrained") === "unconstrained" && filter.airAllowed;
  const minKm = filter.minKm(allowAir);
  const maxKm = filter.maxKm(allowAir);
  for (let i = 0; i < 200; i++) {
    const origin = pick(rng, origins);
    const dest = pick(rng, dests);
    if (!origin || !dest || dest.id === origin.id) continue;
    if (opts.exclude?.has(origin.id + ">" + dest.id)) continue;
    const km = haversineKm(origin.lat, origin.lng, dest.lat, dest.lng);
    if (km < minKm || km > maxKm) continue;
    return { origin, dest, allowAir };
  }
  return null;
}
