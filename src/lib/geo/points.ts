// Validation de points géographiques [lat, lng] — partagée client/serveur.
//
// Un point invalide (NaN, hors bornes WGS84) fait planter MapLibre
// (« Invalid LngLat latitude value: must be between -90 and 90 ») : toute
// géométrie reçue d'une source externe (polyline MOTIS, Overpass, géométrie
// stockée) est assainie AVANT d'être tracée ou cadrée.

/** true si le point est un [lat, lng] WGS84 valide et fini. */
export function isValidLatLng(p: unknown): p is [number, number] {
  return (
    Array.isArray(p) &&
    p.length >= 2 &&
    Number.isFinite(p[0]) &&
    Number.isFinite(p[1]) &&
    Math.abs(p[0]) <= 90 &&
    Math.abs(p[1]) <= 180
  );
}

/**
 * Assainit une polyligne : ne garde que les points valides. Retourne une
 * liste vide si moins de 2 points valides (géométrie inutilisable).
 */
export function sanitizeLatLngs(points: ReadonlyArray<[number, number]>): [number, number][] {
  const out: [number, number][] = [];
  for (const p of points) {
    if (isValidLatLng(p)) out.push([p[0], p[1]]);
  }
  return out.length >= 2 ? out : [];
}
