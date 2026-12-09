// Fun facts et citations affichés sous l'écran de chargement pendant la
// génération d'un itinéraire (détourner l'attention pendant l'attente).
// Faits transport / Europe, en français.

export const FUN_FACTS: readonly string[] = [
  "Le TGV français détient le record du monde de vitesse sur rail : 574,8 km/h (2007).",
  "La ligne Paris–Marseille en TGV met environ 3 h, contre plus de 24 h en diligence au XIXᵉ siècle.",
  "Le tunnel sous la Manche (Eurotunnel) fait 50,45 km : c'est le plus long tunnel sous-marin du monde.",
  "La gare de Lyon-Perrache compte une horloge monumentale installée en 1900.",
  "Le métro de Paris compte 16 lignes et plus de 300 stations.",
  "Le train de nuit Paris–Vienne a été relancé en 2021 après 14 ans d'interruption.",
  "L'Orient-Express a relié Paris à Istanbul pour la première fois en 1883.",
  "La vitesse commerciale moyenne d'un TGV est d'environ 250 km/h.",
  "Le réseau ferré français compte plus de 27 000 km de lignes.",
  "Le Thalys (devenu Eurostar) a franchi pour la première fois la Manche en 1994.",
  "Un TER moyen parcourt environ 60 km/h, arrêts compris.",
  "La plus longue ligne de train de nuit d'Europe relie Zurich à Berlin (environ 8 h).",
  "Le viaduc de Garabit, dessiné par Gustave Eiffel, enjambe la Truyère sur 165 m.",
  "La première ligne de métro du monde a ouvert à Londres en 1863 (vapeur).",
  "Le pass Eurail permet de traverser 33 pays avec un seul billet.",
  "« Le voyage est la seule chose qu'on achète qui nous rend plus riches. » — proverbe chinois",
  "« Un bon voyageur n'a pas d'itinéraire fixe. » — Lao Tseu",
  "« Il n'y a pas de mauvais trajets, seulement de mauvaises compagnies. » — proverbe de gare",
  "« Le bonheur, c'est une direction, pas un lieu. » — anonyme",
  "La gare du Nord à Paris accueille plus de 200 millions de voyageurs par an.",
];

/** Fun fact à l'index donné (boucle). */
export function funFactAt(index: number): string {
  if (FUN_FACTS.length === 0) return "";
  return FUN_FACTS[((index % FUN_FACTS.length) + FUN_FACTS.length) % FUN_FACTS.length]!;
}
