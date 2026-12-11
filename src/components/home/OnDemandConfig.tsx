"use client";

// Écran de configuration d'une partie à la demande (M6), atteint depuis
// l'écran principal (/). Trois choix :
// - périmètre : Europe (train + avion) ou France & train (100 % rail) ;
// - difficulté : 3 niveaux = seuils de population des destinations
//   (≥ 50 000 / ≥ 20 000 / toutes les villes, comme la partie quotidienne) ;
// - nombre de tours : entre 3 et 5.
// « Lancer la partie » pousse la configuration en query string vers /jouer
// (?scope=…&difficulty=…&rounds=…) : c'est /jouer qui générera ensuite le
// match à la demande correspondant (la génération arrivera avec M6).

import { useState } from "react";
import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { LOGO_SRC } from "@/lib/logo";
import {
  CARBON_OPTIONS,
  carbonForScope,
  DIFFICULTY_OPTIONS,
  ON_DEMAND_DEFAULTS,
  ON_DEMAND_ROUNDS_MAX,
  ON_DEMAND_ROUNDS_MIN,
  ON_DEMAND_ROUNDS_OPTIONS,
  SCOPE_OPTIONS,
  serializeOnDemandParams,
  type CarbonOption,
  type OnDemandConfig as OnDemandConfigValue,
  type OnDemandDifficulty,
  type OnDemandScope,
} from "@/lib/on-demand";

/** Options Oui/Non pour l'affichage de la distance au but. */
const SHOW_DISTANCE_OPTIONS = [
  { value: true, label: "Oui", desc: "Voir la distance de chaque tentative à la destination." },
  { value: false, label: "Non", desc: "Pas de distance précise, seule une indication vague." },
] as const;

export default function OnDemandConfig() {
  const router = useRouter();
  const [scope, setScope] = useState<OnDemandScope>(ON_DEMAND_DEFAULTS.scope);
  const [difficulty, setDifficulty] = useState<OnDemandDifficulty>(ON_DEMAND_DEFAULTS.difficulty);
  const [rounds, setRounds] = useState<number>(ON_DEMAND_DEFAULTS.rounds);
  const [showDistance, setShowDistance] = useState<boolean>(ON_DEMAND_DEFAULTS.showDistance);
  const [carbon, setCarbon] = useState<CarbonOption>(ON_DEMAND_DEFAULTS.carbon);

  // Empreinte carbone effective : le périmètre France impose « minimale ».
  const effectiveCarbon = carbonForScope(scope, carbon);

  const launch = () => {
    const config: OnDemandConfigValue = { scope, difficulty, rounds, showDistance, carbon: effectiveCarbon };
    router.push("/jouer?" + serializeOnDemandParams(config));
  };

  return (
    <div className="dm-wrap">
      <header className="dm-topbar">
        <Link className="dm-logo" href="/">
          <Image
            src={LOGO_SRC}
            alt=""
            width={40}
            height={24}
            className="dm-logo-img"
            unoptimized
            priority
          />
          <span className="dm-logo-text">
            Itin<span>aris</span>
          </span>
        </Link>
        <span>Partie à la demande</span>
      </header>

      <main className="dm-home">
        <p className="dm-eyebrow">Mode à la demande</p>
        <h1 className="dm-title">
          Configuration de la <span>partie</span>
        </h1>
        <p className="dm-lede">
          Choisis les paramètres de la partie.
        </p>

        <div className="dm-config">
          {/* ---------- Périmètre ---------- */}
          <fieldset className="dm-choice-group">
            <legend>Périmètre</legend>
            <div className="dm-choices">
              {SCOPE_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={"dm-choice" + (scope === opt.value ? " selected" : "")}
                  aria-pressed={scope === opt.value}
                  onClick={() => setScope(opt.value)}
                >
                  <strong>{opt.label}</strong>
                  <span className="dm-choice-desc">{opt.desc}</span>
                </button>
              ))}
            </div>
          </fieldset>

          {/* ---------- Difficulté ---------- */}
          <fieldset className="dm-choice-group">
            <legend>Difficulté</legend>
            <div className="dm-choices">
              {DIFFICULTY_OPTIONS.map((opt) => (
                <button
                  key={opt.value}
                  type="button"
                  className={"dm-choice" + (difficulty === opt.value ? " selected" : "")}
                  aria-pressed={difficulty === opt.value}
                  onClick={() => setDifficulty(opt.value)}
                >
                  <strong>{opt.label}</strong>
                  <span className="dm-choice-desc">{opt.desc}</span>
                </button>
              ))}
            </div>
          </fieldset>
          {/* ---------- Affichage de la distance au but ---------- */}
          <fieldset className="dm-choice-group">
            <legend>Afficher la distance au but après chaque essai ?</legend>
            <div className="dm-choices">
              {SHOW_DISTANCE_OPTIONS.map((opt) => (
                <button
                  key={String(opt.value)}
                  type="button"
                  className={"dm-choice" + (showDistance === opt.value ? " selected" : "")}
                  aria-pressed={showDistance === opt.value}
                  onClick={() => setShowDistance(opt.value)}
                >
                  <strong>{opt.label}</strong>
                  <span className="dm-choice-desc">{opt.desc}</span>
                </button>
              ))}
            </div>
          </fieldset>

          {/* ---------- Empreinte carbone (sélectionnable uniquement pour
              l'Europe ; imposée à « empreinte minimale » pour la France) ---------- */}
          <fieldset className="dm-choice-group">
            <legend>Empreinte carbone</legend>
            <div className="dm-choices">
              {CARBON_OPTIONS.map((opt) => {
                const selectable = scope === "europe";
                const selected = effectiveCarbon === opt.value;
                return (
                  <button
                    key={opt.value}
                    type="button"
                    className={"dm-choice" + (selected ? " selected" : "")}
                    aria-pressed={selected}
                    disabled={!selectable}
                    title={
                      selectable
                        ? opt.desc
                        : "Empreinte carbone non sélectionnable pour le périmètre France : empreinte minimale imposée (100 % train)."
                    }
                    onClick={() => setCarbon(opt.value)}
                  >
                    <strong>{opt.label}</strong>
                    <span className="dm-choice-desc">{opt.desc}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          {/* ---------- Nombre de tours ---------- */}
          <fieldset className="dm-choice-group">
            <legend>Nombre de tours</legend>
            <div
              className="dm-segmented"
              role="group"
              aria-label={`Nombre de tours, entre ${ON_DEMAND_ROUNDS_MIN} et ${ON_DEMAND_ROUNDS_MAX}`}
            >
              {ON_DEMAND_ROUNDS_OPTIONS.map((n) => (
                <button
                  key={n}
                  type="button"
                  className={rounds === n ? "selected" : ""}
                  aria-pressed={rounds === n}
                  onClick={() => setRounds(n)}
                >
                  {n} tours
                </button>
              ))}
            </div>
          </fieldset>


          <div className="dm-config-actions">
            <button type="button" className="dm-btn dm-btn-primary" onClick={launch}>
              ▶ Lancer la partie (le jeu peut prendre longtemps à charger)
            </button>
            <Link className="dm-btn" href="/">
              ← Retour à l&apos;accueil
            </Link>
          </div>
        </div>
      </main>
    </div>
  );
}
