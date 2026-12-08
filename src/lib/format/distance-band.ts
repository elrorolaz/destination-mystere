// Bandes de distance « floues » (M6) : quand une partie est configurée SANS
// distance précise (distance=0), chaque essai ne renvoie qu'un MOT décrivant
// la distance au but, avec sa couleur — jamais de kilométrage.
//
// Seuils Europe : ultra lointain ≥ 2000 km, très lointain ≥ 1000 km,
// lointain ≥ 500 km, distance moyenne ≥ 200 km, proche ≥ 100 km,
// très proche < 100 km. Pour un périmètre France, les seuils sont DIVISÉS
// PAR DEUX (≥ 1000 / 500 / 250 / 100 / 50 km).

export interface DistanceBand {
  key: "ultra" | "tres-lointain" | "lointain" | "moyen" | "proche" | "tres-proche";
  label: string;
  color: string;
  /** Seuil (km, périmètre Europe) à partir duquel la bande s'applique. */
  minKm: number;
}

/** Bandes triées du plus loin au plus proche (seuil décroissant). */
export const DISTANCE_BANDS: readonly DistanceBand[] = [
  { key: "ultra", label: "ultra lointain", color: "#101014", minKm: 2000 },
  { key: "tres-lointain", label: "très lointain", color: "#8b1e1e", minKm: 1000 },
  { key: "lointain", label: "lointain", color: "#e4574f", minKm: 500 },
  { key: "moyen", label: "distance moyenne", color: "#e8912d", minKm: 200 },
  { key: "proche", label: "proche", color: "#3fb984", minKm: 100 },
  { key: "tres-proche", label: "très proche", color: "#4a90e2", minKm: 0 },
];

/** Échelle des seuils selon le périmètre : France → divisée par deux. */
export function bandScaleForScope(scope: string | null | undefined): number {
  return scope === "france" ? 0.5 : 1;
}

/**
 * Bande de distance pour `distanceKm`, selon le périmètre du match
 * (seuils divisés par deux en France). Retourne toujours une bande.
 */
export function distanceBandFor(
  distanceKm: number,
  scope?: string | null,
): DistanceBand {
  const scale = bandScaleForScope(scope);
  for (const band of DISTANCE_BANDS) {
    if (distanceKm >= band.minKm * scale) return band;
  }
  return DISTANCE_BANDS[DISTANCE_BANDS.length - 1]!;
}
