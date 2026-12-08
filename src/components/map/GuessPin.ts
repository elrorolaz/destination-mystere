// Fabrique des épingles de propositions pour la carte (M3).
// DOM volontaire : le contenu animé doit vivre dans un élément enfant, car
// MapLibre réserve l'élément racine d'un marker pour son propre transform.
//
// UX : chaque épingle affiche directement sous son numéro le retour de la
// tentative (distance au but « à X km », §1.2 — ou, sans distance, le mot de
// la bande colorée, M6), pour que le joueur voie son erreur sans quitter la carte.

import type { DistanceBand } from "@/lib/format/distance-band";

/** « 1234.4 » → « 1 234 » (fr-FR). */
function formatKm(distanceKm: number): string {
  return Math.round(distanceKm).toLocaleString("fr-FR");
}

/**
 * Élément DOM d'une épingle numérotée avec son retour de distance
 * (à envelopper dans un Marker) :
 * - mode distance : « à X km » ;
 * - mode sans distance (M6, distance=0) : UNIQUEMENT le mot de la bande
 *   (ex. « proche »), coloré — jamais de kilométrage.
 */
export function createGuessMarker(
  attemptNumber: number,
  correct: boolean,
  distanceKm?: number,
  band?: DistanceBand | null,
): HTMLElement {
  const el = document.createElement("div");
  el.className = "dm-guess-pin" + (correct ? " correct" : "");

  const num = document.createElement("span");
  num.className = "dm-guess-num";
  num.textContent = String(attemptNumber);
  el.appendChild(num);

  if (!correct && distanceKm !== undefined) {
    const dist = document.createElement("span");
    dist.className = "dm-guess-dist";
    dist.textContent = "à " + formatKm(distanceKm) + " km";
    el.appendChild(dist);
    el.title = "Essai " + String(attemptNumber) + " : à " + formatKm(distanceKm) + " km du but";
  } else if (!correct && band) {
    // Badge « flou » : fond = couleur de la bande (noir pour « ultra
    // lointain »), texte blanc pour rester lisible sur la carte.
    const dist = document.createElement("span");
    dist.className = "dm-guess-dist dm-guess-band";
    dist.textContent = band.label;
    dist.style.backgroundColor = band.color;
    dist.style.borderColor = "transparent";
    dist.style.color = "#fff";
    el.appendChild(dist);
    el.title = "Essai " + String(attemptNumber) + " : " + band.label;
  } else {
    el.title = correct ? "Destination trouvée !" : "Essai " + String(attemptNumber);
  }
  return el;
}
