// Score standard, score de proximité et multiplicateurs par itinéraire
// (spécification §1.3, échelonnement de la difficulté sur les 3 itinéraires).

export const MAX_ATTEMPTS = 6;

/** Score par essai réussi : 1000, 850, 700, 550, 400, 250. */
export const STANDARD_SCORES = [1000, 850, 700, 550, 400, 250] as const;

/** Score d'une victoire à l'essai « attemptNumber » (1 à 6). */
export function standardScore(attemptNumber: number): number {
  if (
    !Number.isInteger(attemptNumber) ||
    attemptNumber < 1 ||
    attemptNumber > MAX_ATTEMPTS
  ) {
    throw new Error("standardScore : essai hors bornes " + String(attemptNumber));
  }
  const score = STANDARD_SCORES[attemptNumber - 1];
  return score ?? 0;
}

/* ---------- Score de proximité (échec au dernier essai) ---------- */

/**
 * Rayon de la zone de proximité : 300 km. Au-delà, le score de proximité
 * vaut 0.
 */
export const PROXIMITY_RADIUS_KM = 300;
/** Points de référence à 0 km — la valeur d'une victoire au DERNIER essai (6ᵉ). */
export const PROXIMITY_MAX_POINTS = STANDARD_SCORES[MAX_ATTEMPTS - 1] ?? 250;

/**
 * Score de proximité après le dernier essai (§1.3) : la DERNIÈRE réponse
 * rapporte un score dégressif selon sa distance d au but —
 * arrondi de 250 × (1 − d/300), c'est-à-dire la valeur d'une victoire au 6ᵉ
 * essai (250) multipliée par un facteur (1 − d/300) inversement
 * proportionnel à la distance. **0 si d dépasse 300 km** (ou entrée
 * invalide). Le résultat est donc toujours ≤ 250 : être proche ne rapporte
 * jamais plus que trouver la ville.
 */
export function proximityScore(distanceKm: number): number {
  if (!Number.isFinite(distanceKm) || distanceKm < 0) return 0;
  if (distanceKm >= PROXIMITY_RADIUS_KM) return 0;
  return Math.round(PROXIMITY_MAX_POINTS * (1 - distanceKm / PROXIMITY_RADIUS_KM));
}

/* ---------- Multiplicateur de score par itinéraire ---------- */

/**
 * Multiplicateurs de score du match QUOTIDIEN (3 itinéraires), qui suivent la
 * difficulté croissante : ×1 pour le premier (villes majeures), ×1,5 pour le
 * deuxième, ×2 pour le troisième (toutes les villes). Le score final reste le
 * total des manches.
 */
export const ROUTE_SCORE_MULTIPLIERS = [1, 1.5, 2] as const;

/**
 * Multiplicateur de l'itinéraire `routeIndex` (1-based, borné) d'un match de
 * `routeCount` manches : échelonné LINÉAIREMENT de ×1 (1ᵉʳ) à ×2 (dernier).
 * Pour 3 manches on retombe exactement sur ROUTE_SCORE_MULTIPLIERS
 * (×1 / ×1,5 / ×2) ; pour N manches (partie à la demande, 3 à 5) :
 * ×1, ×1,25, ×1,5, ×1,75, ×2 pour 5 manches. 1 manche (tutoriel) → ×1.
 */
export function routeScoreMultiplier(
  routeIndex: number,
  routeCount: number = ROUTE_SCORE_MULTIPLIERS.length,
): number {
  const count = Math.max(1, Math.trunc(routeCount));
  if (count <= 1) return 1;
  const i = Math.min(Math.max(Math.trunc(routeIndex) - 1, 0), count - 1);
  if (count === ROUTE_SCORE_MULTIPLIERS.length) {
    return ROUTE_SCORE_MULTIPLIERS[i] ?? 1;
  }
  return Math.round((1 + i / (count - 1)) * 100) / 100;
}

/** Applique le multiplicateur de l'itinéraire à un score brut (arrondi). */
export function applyRouteMultiplier(
  score: number,
  routeIndex: number,
  routeCount?: number,
): number {
  if (!Number.isFinite(score) || score < 0) return 0;
  return Math.round(score * routeScoreMultiplier(routeIndex, routeCount));
}
