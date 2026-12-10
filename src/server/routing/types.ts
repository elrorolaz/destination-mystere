// Segment et itinéraire — structure pivot du jeu (spécification §4).
// Un seul champ « journey » alimente toute la mécanique : chaque indice est
// une projection de cette structure.

export type TransportMode = "rail" | "air" | "urban" | "intercity_bus";

/**
 * Extension documentée : une correspondance (marche ou attente) est un
 * segment sans mode de transport. Elle est comptée dans la durée totale mais
 * n'apparaît pas dans l'indice A (modes de transport).
 */
export type SegmentKind = TransportMode | "connection";

export interface JourneySegment {
  index: number;
  kind: SegmentKind;
  /** TER, TGV, Métro, Tram, RER, Avion, S-Bahn… — indice A (si transport). */
  modeDetail: string;
  /** Ligne ou compagnie — indice C. */
  lineOrCarrier: string;
  /** Durée du segment en minutes — indice B. */
  durationMin: number;
  from: string;
  to: string;
  /** Arrêts desservis — source de l'indice E. */
  intermediateStops?: string[];
  /**
   * Coordonnées [lat, lng] de l'extrémité de départ — optionnelles.
   * Ajoutées par le planner (M2) ou le fixture de démonstration ; elles servent
   * uniquement au tracé de fin de partie (M3) et ne modifient aucune projection
   * des indices. C'est grâce à elles que le tracé suit les voies ferrées.
   */
  fromCoord?: [number, number];
  /** Coordonnées [lat, lng] de l'extrémité d'arrivée — optionnelles. */
  toCoord?: [number, number];
  /**
   * Géométrie réelle du tronçon (points [lat, lng]) quand le routeur la
   * fournit (legGeometry MOTIS : voies ferrées pour un train, routes pour un
   * bus/autocar, voies de métro/tram pour l'urbain) — sert UNIQUEMENT au
   * tracé de fin de partie qui suit les vraies infrastructures.
   */
  geometry?: Array<[number, number]>;
  /**
   * Horaires réels du segment (ISO 8601 Z) — optionnels, ajoutés par le
   * planner (M2). Ils servent UNIQUEMENT à la vérification : chaque leg est
   * re-joué auprès du routeur à SON horaire de départ, pas à celui du trajet.
   */
  startTime?: string;
  endTime?: string;
  /**
   * Leg estimé et non rejouable tel quel contre le GTFS (ex. navette
   * aéroport quand le réseau ne dessert pas l'aérogare) — la vérification
   * le contrôle par sa chaîne (arrivée à l'aéroport) plutôt que par GTFS.
   */
  estimated?: boolean;
}

export interface Journey {
  totalDurationMin: number;
  segments: JourneySegment[];
}

/** Projection des indices à partir d'un itinéraire (implémentation M2). */
export interface DailyJourney extends Journey {
  /** Date du défi (AAAA-MM-JJ, fuseau Europe/Paris) — graine du tirage. */
  challengeDate: string;
  originCityId: string;
  destCityId: string;
}
