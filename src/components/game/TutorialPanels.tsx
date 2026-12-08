"use client";

// Panneaux du tutoriel (M6, /jouer?tutoriel=1) : un panneau à la fois, en bas
// à gauche de l'écran de jeu. Chaque panneau validé (« Compris ») est
// mémorisé en sessionStorage pour le match courant et ne réapparaît plus
// (même après rechargement de la page en pleine partie).

import { useEffect, useState } from "react";
import type { PublicChallengeState } from "@/lib/game-types";
import { TUTORIAL_PANEL_KEYS, tutorialPanelsFor } from "@/lib/tutorial";

export default function TutorialPanels({ state }: { state: PublicChallengeState }) {
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());

  // Recharge les panneaux déjà validés quand on change de match.
  useEffect(() => {
    const seen = new Set<string>();
    for (const key of TUTORIAL_PANEL_KEYS) {
      try {
        if (window.sessionStorage.getItem(`dm-tuto-${state.date}-${key}`) === "1") {
          seen.add(key);
        }
      } catch {
        // sessionStorage indisponible : on affiche tout, sans persistance.
      }
    }
    setDismissed(seen);
  }, [state.date]);

  const current = tutorialPanelsFor(state, dismissed)[0];
  if (!current) return null;

  const close = () => {
    try {
      window.sessionStorage.setItem(`dm-tuto-${state.date}-${current.key}`, "1");
    } catch {
      // Sans persistance, le panneau réapparaîtra au prochain rendu.
    }
    setDismissed((prev) => new Set(prev).add(current.key));
  };

  return (
    <div className="dm-tuto-panel" role="note" aria-live="polite">
      <div className="dm-card dm-tuto-card">
        <strong>{current.title}</strong>
        <p className="dm-hint-body">{current.body}</p>
        <button className="dm-btn" type="button" onClick={close}>
          Compris
        </button>
      </div>
    </div>
  );
}
