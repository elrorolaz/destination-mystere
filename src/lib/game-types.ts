// Types du payload public du jeu — partagés entre les routes API et l'écran
// de jeu (M3).
//
// CONTRAT ANTI-TRICHE (spécification §7) : aucun de ces types ne transporte
// le « journey » complet ni la destination tant que la partie est ACTIVE.
// Le serveur reste seul maître de la vérité ; ce fichier ne contient aucune
// logique de jeu, uniquement des formes de données.

import type { DistanceBand } from "./format/distance-band.ts";

export type PublicStatus = "ACTIVE" | "WON" | "LOST";

/** Statut d'une manche (itinéraire) du match : PENDING = pas encore commencée. */
export type PublicRouteStatus = PublicStatus | "PENDING";

/** Nombre d'itinéraires joués chaque jour (match en 3 manches). */
export const ROUTE_COUNT = 3;

export interface PublicCityInfo {
  name: string;
  country: string;
  lat: number;
  lng: number;
}

export interface PublicGuess {
  attemptNumber: number;
  city: PublicCityInfo;
  /**
   * Distance orthodromique ville devinée → destination, en km (§1.2).
   * **null quand la partie est configurée sans distance précise** (M6,
   * distance=0) : la seule indication servie est alors `distanceBand`.
   */
  distanceKm: number | null;
  /**
   * Bande « floue » de la distance au but (mot + couleur, M6) — servie
   * UNIQUEMENT quand la partie est configurée sans distance précise.
   */
  distanceBand: DistanceBand | null;
  correct: boolean;
}

export interface PublicHint {
  key: "A" | "B" | "C" | "D" | "E";
  title: string;
  body: string;
}

export interface PublicSegmentView {
  index: number;
  kind: string;
  modeDetail: string;
  lineOrCarrier: string;
  durationMin: number;
  from: string;
  to: string;
}

export interface PublicJourneyView {
  totalDurationMin: number;
  segments: PublicSegmentView[];
}

/** Résultat public d'une manche (itinéraire) du match. */
export interface PublicRouteResult {
  /** 1..ROUTE_COUNT. */
  index: number;
  status: PublicRouteStatus;
  attemptCount: number;
  score: number;
  /** Départ de l'itinéraire — révélé quand la manche est terminée. */
  origin: PublicCityInfo | null;
  /** Destination — révélée quand la manche est terminée (§7). */
  destination: PublicCityInfo | null;
  /** Distance du dernier essai à la destination (manche terminée). Null si distance masquée. */
  lastDistanceKm: number | null;
  /** Bande floue du dernier essai (manche terminée), servie si distance masquée (M6). */
  lastBand: DistanceBand | null;
  /**
   * Historique des essais de la manche en carrés (🟥/🟩) — repris tel quel
   * dans le texte de partage (aucun nom de ville : pas de spoiler).
   */
  squares: string;
  /**
   * Seuil de population de la destination de cette manche (niveau de
   * difficulté : 50 000 / 20 000 / 0) — affiché tel quel ("villes ≥ …").
   */
  destMinPopulation: number;
}

export interface PublicChallengeState {
  /** Clé AAAA-MM-JJ du défi, fuseau Europe/Paris. */
  date: string;
  /** Manche en cours : 1..routeCount. */
  routeIndex: number;
  /** Nombre d'itinéraires du match (3). */
  routeCount: number;
  /**
   * Multiplicateur de score de la manche en cours (×1 / ×1,5 / ×2 selon
   * l'itinéraire, dans l'ordre de difficulté croissante) : le score affiché
   * est déjà multiplié côté serveur.
   */
  routeMultiplier: number;
  /**
   * Seuil de population de la DESTINATION de la manche en cours (niveau de
   * difficulté : 50 000 / 20 000 / 0) : seules les villes ≥ ce seuil sont
   * affichées et cliquables sur la carte pendant la manche.
   */
  destMinPopulation: number;
  /** Vrai quand toutes les manches sont terminées → écran de résultat final. */
  matchFinished: boolean;
  /** Somme des scores des manches terminées. */
  totalScore: number;
  /**
   * Afficher la distance au but après chaque essai (paramètre de la partie,
   * M6) : quand false, `distanceKm` des guesses vaut null. Quotidien : true.
   */
  showDistance: boolean;
  /**
   * Périmètre du match : "europe" | "france" | "tutorial" (à la demande),
   * null pour le quotidien. Sert au centrage initial de la carte (france).
   */
  matchScope: string | null;
  /** Un résumé par itinéraire (3 entrées). */
  routeResults: PublicRouteResult[];
  // --- état de la manche courante ---
  origin: PublicCityInfo;
  totalDurationMin: number;
  status: PublicStatus;
  attemptCount: number;
  score: number;
  guesses: PublicGuess[];
  hints: PublicHint[];
  /** Fin de manche uniquement (§7). */
  destination: PublicCityInfo | null;
  /** Fin de manche uniquement (§7). */
  journey: PublicJourneyView | null;
}

/** Tracé d'un segment pour l'écran de fin : points [lat, lng]. */
export interface SegmentTrace {
  index: number;
  kind: string;
  /** Itinéraire d'origine (1..3) quand plusieurs itinéraires sont tracés. */
  routeIndex?: number;
  /**
   * Vrai si la géométrie suit une infrastructure réelle : voies ferrées pour
   * le rail, routes pour bus/autocar, voies urbaines pour l'urbain (géométrie
   * GTFS du leg ou OpenStreetMap), arc aérien pour air. Faux pour une courbe
   * de repli indicative (correspondance ou repli lisse).
   */
  followsTracks: boolean;
  geometry: Array<[number, number]>;
}

/** Ville renvoyée à la carte (couche « constellation », M3). */
export interface CityMapPoint {
  id: string;
  name: string;
  country: string;
  lat: number;
  lng: number;
  population: number;
  hasTrainStation: boolean;
}

/** Résumé d'une manche du match du jour, pour l'écran d'accueil. */
export interface HomeRouteSummary {
  /** 1..ROUTE_COUNT. */
  index: number;
  status: PublicRouteStatus;
  score: number;
  /** Carrés 🟥/🟩 des essais de la manche (texte de partage, anti-spoiler). */
  squares: string;
  /**
   * Performance de la manche pour l'affichage : nombre d'essais si la
   * destination a été trouvée (WON), sinon null.
   */
  attemptCount: number;
  /**
   * Distance du dernier essai à la destination (km), servie UNIQUEMENT
   * quand la manche est terminée sans être trouvée (LOST) — l'info a déjà
   * été révélée au joueur pendant la partie. Null sinon (anti-spoiler §7).
   */
  lastDistanceKm: number | null;
}

/**
 * Résumé du match du jour pour l'écran d'accueil (GET /api/home). Ne contient
 * JAMAIS de destination ni de journey (§7) : uniquement des statuts, des
 * scores et des carrés — la partie du jour y reste masquée tant qu'elle est
 * en cours.
 */
export interface HomeSummary {
  /** Clé AAAA-MM-JJ du défi, fuseau Europe/Paris. */
  date: string;
  /** Au moins un essai joué aujourd'hui (sinon la partie n'a pas commencé). */
  played: boolean;
  /** Les ROUTE_COUNT manches sont terminées → le score est définitif. */
  matchFinished: boolean;
  totalScore: number;
  routes: HomeRouteSummary[];
}
