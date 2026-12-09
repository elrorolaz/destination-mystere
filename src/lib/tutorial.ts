// Panneaux du tutoriel (M6, /jouer?tutoriel=1) : à chaque étape clé de la
// partie, un petit panneau explique quoi regarder et où. Logique pure
// (testable) ; le rendu est dans src/components/game/TutorialPanels.tsx.
//
// Les textes par défaut ci-dessous sont volontairement sobres : ils sont
// destinés à être réécrits (voir README §1.2 et docs/SPECIFICATION.md).

import type { PublicChallengeState } from "./game-types.ts";

/** Un panneau tutoriel à afficher (un seul à la fois, dans l'ordre). */
export interface TutorialPanel {
  key: string;
  title: string;
  body: string;
}

/** Clés de panneaux possibles (persistance sessionStorage côté client). */
export const TUTORIAL_PANEL_KEYS = ["start", "dist", "A", "B", "C", "D", "E"] as const;

type TutorialState = Pick<
  PublicChallengeState,
  "status" | "attemptCount" | "guesses" | "hints" | "showDistance"
>;

/**
 * Panneaux tutoriel à afficher pour l'état courant, dans l'ordre :
 * 1. au démarrage (partie active, 0 essai) : principe du jeu + où voir la
 *    ville de départ, la durée du trajet et le nombre d'essais ;
 * 2. après la première tentative : à quoi correspond la distance affichée
 *    (ou la bande colorée si la distance est masquée) ;
 * 3. à chaque indice débloqué (A→E) : où l'indice est affiché et ce qu'il
 *    signifie.
 * `dismissed` = clés de panneaux déjà validés (« Compris ») pour ce match.
 */
export function tutorialPanelsFor(
  state: TutorialState,
  dismissed: ReadonlySet<string>,
): TutorialPanel[] {
  const panels: TutorialPanel[] = [];

  if (state.status === "ACTIVE" && state.attemptCount === 0 && !dismissed.has("start")) {
    panels.push({
      key: "start",
      title: "🎯 Principe du jeu",
      body: "Un itinéraire secret a été calculé entre deux villes. La ville de départ et la durée de trajet te sont données en haut de l'écran, ton objectif est de trouver la ville d'arrivée. Les pastilles numérotées t'indiquent ton nombre d'essais restants. Commence par cliquer sur une ville de la carte pour faire une première tentative.",
    });
  }

  if (state.guesses.length >= 1 && !dismissed.has("dist")) {
    panels.push(
      state.showDistance
        ? {
            key: "dist",
            title: "📏 La distance au but",
            body: "Après chaque essai, le chiffre sur la ville sélectionnée indique à combien de kilomètres se trouve ta proposition de la destination (« à X km du but »), tu peux également retrouver cette information dans le panneau en bas à droite.",
          }
        : {
            key: "dist",
            title: "🎨 La bande de distance",
            body: "Ici, la distance n'est pas chiffrée : le mot coloré sous l'épingle la décrit — très proche (bleu), proche (vert), distance moyenne (orange), lointain (rouge clair), très lointain (rouge sombre), ultra lointain (noir).",
          },
    );
  }

  for (const hint of state.hints) {
    if (!dismissed.has(hint.key)) {
      panels.push({
        key: hint.key,
        title: `🔓 Indice ${hint.key} débloqué`,
        body: `${hint.title} — ${hint.body} Retrouve cet indice dans le panneau « Indices » (colonne de droite).`,
      });
    }
  }

  return panels;
}
