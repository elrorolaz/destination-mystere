"use client";

// Écran de chargement (UX) : affiché pendant la GÉNÉRATION d'un itinéraire
// (création d'un match à la demande, remplissage de la manche suivante, 🎲
// reroll en dev). Quand une progression est disponible (GET /api/match/progress)
// : étape courante, barre de progression DÉTERMINÉE (%), estimation du temps
// restant. En dessous, un panneau fait défiler des fun facts / citations pour
// occuper l'attente.

import { useEffect, useState } from "react";
import Image from "next/image";
import { FUN_FACTS, funFactAt } from "@/lib/fun-facts";
import { formatEta, type GenerationProgress } from "@/lib/generation-progress";
import { LOGO_SRC } from "@/lib/logo";

/** Intervalle de rotation des fun facts (ms). */
const FACT_ROTATION_MS = 5000;

export default function LoadingOverlay({
  title,
  sub,
  progress,
}: {
  /** Message principal, ex. « Génération de l'itinéraire… ». */
  title: string;
  /** Sous-titre explicatif (sous la barre). */
  sub?: string;
  /** Progression servie par /api/match/progress (null = indéterminée). */
  progress?: GenerationProgress | null;
}) {
  // Fun fact courant : rotation toutes les FACT_ROTATION_MS.
  const [factIndex, setFactIndex] = useState(0);
  useEffect(() => {
    if (FUN_FACTS.length <= 1) return;
    const id = setInterval(() => setFactIndex((i) => i + 1), FACT_ROTATION_MS);
    return () => clearInterval(id);
  }, []);

  const percent = progress && progress.totalSteps > 0 ? progress.percent : null;
  const step = progress?.step ?? null;
  const eta = progress ? formatEta(progress.etaMs) : "";

  return (
    <div className="dm-loading" role="status" aria-live="polite">
      <div className="dm-loading-inner">
        <div className="dm-loading-card">
          <Image
            src={LOGO_SRC}
            alt="Logo Itinaris"
            width={1024}
            height={768}
            className="dm-loading-logo"
            unoptimized
            priority
          />
          <div className="dm-spinner" aria-hidden="true" />
          <p className="dm-loading-title">{title}</p>
          <div
            className="dm-progress"
            role="progressbar"
            aria-label="Progression de la génération de l'itinéraire"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent ?? undefined}
          >
            {percent !== null ? (
              <div
                className="dm-progress-bar dm-progress-determinate"
                style={{ width: `${percent}%` }}
              />
            ) : (
              <div className="dm-progress-bar" />
            )}
          </div>
          {step ? (
            <p className="dm-loading-step" aria-live="polite">
              {step}
              {eta ? <span className="dm-loading-eta"> · {eta}</span> : null}
            </p>
          ) : null}
          <p className="dm-loading-sub">
            {sub ?? "Génération de l'itinéraire en cours… cela peut prendre quelques secondes."}
          </p>
        </div>
        <div className="dm-funfacts" aria-label="Le saviez-vous ?">
          <p className="dm-funfacts-label">💡 Le saviez-vous ?</p>
          <p className="dm-funfacts-text" key={factIndex}>
            {funFactAt(factIndex)}
          </p>
        </div>
      </div>
    </div>
  );
}
