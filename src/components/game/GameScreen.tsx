"use client";

// Écran de jeu (M3+, M6) : orchestre l'état public du match — quotidien
// (/api/challenge, /api/guess, /api/route/next) ou à la demande / tutoriel
// (/api/match, /api/match/guess, /api/match/next, selon les query params) —
// et les tracés de fin de manche / de match. Au démarrage d'une partie, seule
// la ville de départ et la durée du trajet sont affichées (les règles vivent
// dans le tutoriel, lancé depuis l'accueil).
//
// Flux : chaque itinéraire terminé → panneau de résultat de la manche, qui ne
// propose QUE « passer au suivant » (ou « voir le résultat final » après le
// 3e). Un clic en-dehors du panneau montre l'itinéraire tracé sur la carte,
// avec un bouton « itinéraire suivant » bien visible. Après le 3e itinéraire,
// un second panneau donne le résultat final (scores des 3 itinéraires, score
// total) avec des boutons de PARTAGE sans spoiler ; en production on ne peut
// pas rejouer (une seule partie par jour — le rejouer n'existe qu'en dev) ;
// clic en-dehors → les 3 itinéraires tracés sur la carte, chacun avec sa
// couleur et son numéro.

import { useCallback, useEffect, useRef, useState } from "react";
import Image from "next/image";
import Link from "next/link";
import type { PublicChallengeState, SegmentTrace } from "@/lib/game-types";
import { formatDuration } from "@/lib/format/duration";
import { formatDestTier } from "@/lib/format/difficulty";
import type { OnDemandConfig } from "@/lib/on-demand";
import { LOGO_SRC } from "@/lib/logo";
import type { GenerationProgress } from "@/lib/generation-progress";
import GameMap from "@/components/map/GameMap";
import {
  getStoredMapTheme,
  getThemeDef,
  storeMapTheme,
  type MapThemeId,
} from "@/components/map/map-themes";
import AttemptHistory from "./AttemptHistory";
import ClueBoard from "./ClueBoard";
import EndScreen from "./EndScreen";
import FinalScreen from "./FinalScreen";
import LoadingOverlay from "./LoadingOverlay";
import TutorialPanels from "./TutorialPanels";

/** Score par essai réussi (§1.3) — miroir client de STANDARD_SCORES. */
const SCORES = [1000, 850, 700, 550, 400, 250];

export default function GameScreen({
  onDemandConfig = null,
  tutorial = false,
}: {
  /** Config d'un match à la demande (query params de /a-la-demande), null = quotidien. */
  onDemandConfig?: OnDemandConfig | null;
  /** /jouer?tutoriel=1 : partie tutoriel (fixture, 1 tour). */
  tutorial?: boolean;
}) {
  const [state, setState] = useState<PublicChallengeState | null>(null);
  const [traces, setTraces] = useState<SegmentTrace[]>([]);
  const [error, setError] = useState<string | null>(null);
  // Requête en cours (proposition, passage à la manche suivante) : discret,
  // AUCUN écran de chargement (la carte reste réactive, juste non cliquable).
  const [busy, setBusy] = useState(false);
  // Génération de nouveaux itinéraires (🎲 reroll dev) : là seulement, overlay.
  const [generating, setGenerating] = useState(false);
  // Génération en cours (création du match à la demande, ou itinéraire suivant
  // pas encore généré) : overlay AVEC progression (étapes, %, ETA) servie par
  // GET /api/match/progress, pollée pendant l'attente.
  const [genLoading, setGenLoading] = useState(false);
  const [genProgress, setGenProgress] = useState<GenerationProgress | null>(null);
  // Panneau de résultat de la manche masqué (croix ✕ ou clic sur la carte)
  // pour voir l'itinéraire tracé.
  const [endHidden, setEndHidden] = useState(false);
  // Panneau de résultat FINAL (match terminé) : affiché quand le joueur sort
  // du panneau de la dernière manche.
  const [finalOpen, setFinalOpen] = useState(false);
  // Incrémenté à chaque nouvelle manche / reroll : la carte est remise à zéro.
  const [resetKey, setResetKey] = useState(0);
  // Compteur de requêtes de tracés : une réponse n'est appliquée que si
  // c'est toujours la plus récente — sinon le tracé de la manche précédente,
  // arrivé en retard, s'afficherait pendant la manche suivante.
  const traceReqRef = useRef(0);
  // Fond de carte choisi (design A/B/C) — persisté en localStorage.
  const [mapTheme, setMapTheme] = useState<MapThemeId>("nuit");
  const isDev = process.env.NODE_ENV === "development";
  // M6 : match à la demande (config) ou tutoriel → endpoints /api/match* ;
  // sinon défi quotidien (/api/challenge, /api/guess, /api/route/next).
  const adhoc = tutorial || onDemandConfig !== null;

  // Lecture du thème mémorisé au montage (localStorage indisponible en SSR).
  useEffect(() => {
    setMapTheme(getStoredMapTheme());
  }, []);

  const chooseTheme = useCallback((id: MapThemeId) => {
    setMapTheme(id);
    storeMapTheme(id);
  }, []);

  /** Charge les tracés : une manche ({route}) ou tous les itinéraires ({all}). */
  const loadTraces = useCallback(
    async (opts?: { all?: boolean; route?: number }) => {
      const reqId = ++traceReqRef.current;
      try {
        const params = new URLSearchParams();
        if (adhoc) params.set("match", "adhoc");
        if (opts?.all) params.set("all", "1");
        else if (opts?.route) params.set("route", String(opts.route));
        const res = await fetch("/api/route-geometry" + (params.size ? "?" + params : ""));
        if (!res.ok) return;
        const json = (await res.json()) as { traces?: SegmentTrace[] };
        // Requête dépassée (manche suivante / reroll entre-temps) : on ignore.
        if (reqId !== traceReqRef.current) return;
        setTraces(json.traces ?? []);
      } catch {
        // Le tracé est indicatif : son absence n'est pas bloquante.
      }
    },
    [adhoc],
  );

  /**
   * Charge l'état public du match : GET /api/challenge (quotidien) ou
   * POST /api/match (à la demande / tutoriel — crée ou reprend le match).
   */
  const loadState = useCallback(async () => {
    if (adhoc) {
      // Le serveur lit showDistance (boolean) et/ou distance ("0"/"1").
      const body = tutorial
        ? { tutorial: true }
        : { ...onDemandConfig, distance: onDemandConfig?.showDistance === false ? "0" : "1" };
      return fetch("/api/match", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
    }
    return fetch("/api/challenge");
  }, [adhoc, tutorial, onDemandConfig]);

  // Polling de la progression de génération (uniquement en match à la demande)
  // pendant qu'un écran de chargement avec progression est affiché.
  useEffect(() => {
    if (!genLoading || !adhoc) return;
    let cancelled = false;
    const tick = async () => {
      try {
        const res = await fetch("/api/match/progress");
        if (res.ok && !cancelled) setGenProgress((await res.json()) as GenerationProgress);
      } catch {
        // Le polling est best-effort : sans réponse, l'overlay reste indéterminé.
      }
    };
    void tick();
    const id = setInterval(() => void tick(), 800);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [genLoading, adhoc]);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      if (adhoc) setGenLoading(true); // création du match : la route 1 est calculée
      try {
        const res = await loadState();
        const json: unknown = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          const message = (json as { error?: string }).error;
          setError(message ?? "Partie indisponible pour le moment.");
          return;
        }
        const challenge = json as PublicChallengeState;
        setState(challenge);
        setEndHidden(false);
        setFinalOpen(false);
        // Tracés : manche courante si terminée, tous les itinéraires si match terminé.
        if (challenge.matchFinished) {
          void loadTraces({ all: true });
        } else if (challenge.status !== "ACTIVE") {
          void loadTraces({ route: challenge.routeIndex });
        }
      } catch {
        if (!cancelled) setError("Connexion impossible. Recharger la page.");
      } finally {
        if (!cancelled) setGenLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loadState, loadTraces, adhoc]);

  const handleGuess = useCallback(
    async (lat: number, lng: number) => {
      if (busy || !state || state.status !== "ACTIVE") return;
      setBusy(true);
      try {
        const res = await fetch(adhoc ? "/api/match/guess" : "/api/guess", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ lat, lng }),
        });
        const json: unknown = await res.json();
        if (res.ok) {
          const next = json as PublicChallengeState;
          setState(next);
          if (next.status !== "ACTIVE") {
            void loadTraces(
              next.matchFinished ? { all: true } : { route: next.routeIndex },
            );
          }
        } else {
          const message = (json as { error?: string }).error;
          setError(message ?? "Proposition refusée.");
          setTimeout(() => setError(null), 2500);
        }
      } catch {
        setError("Connexion impossible.");
        setTimeout(() => setError(null), 2500);
      } finally {
        setBusy(false);
      }
    },
    [busy, state, loadTraces, adhoc],
  );

  /**
   * « Itinéraire suivant » (panneau de résultat d'une manche) : après le
   * dernier itinéraire, ouvre directement le panneau de résultat final ;
   * sinon appelle POST /api/route/next (quotidien) ou /api/match/next (à la
   * demande) et remet la carte à zéro pour la nouvelle manche.
   */
  const handleNext = useCallback(async () => {
    if (busy || !state) return;
    if (state.matchFinished) {
      // Sortie du panneau classique de la dernière manche → panneau final.
      setEndHidden(true);
      setFinalOpen(true);
      return;
    }
    setBusy(true);
    // Match à la demande : l'itinéraire suivant peut ne pas être encore généré
    // (calcul en arrière-plan) → on remet l'écran de chargement AVEC sa
    // progression pendant l'appel.
    if (adhoc) setGenLoading(true);
    try {
      const res = await fetch(adhoc ? "/api/match/next" : "/api/route/next", { method: "POST" });
      const json: unknown = await res.json();
      if (res.ok) {
        const next = json as PublicChallengeState;
        setState(next);
        // Annule un éventuel tracé de la manche précédente encore en vol.
        traceReqRef.current += 1;
        setTraces([]);
        setEndHidden(false);
        setFinalOpen(false);
        setResetKey((k) => k + 1);
        if (next.status !== "ACTIVE") {
          void loadTraces(next.matchFinished ? { all: true } : { route: next.routeIndex });
        }
      } else {
        const message = (json as { error?: string }).error;
        setError(message ?? "Passage à l'itinéraire suivant refusé.");
        setTimeout(() => setError(null), 2500);
      }
    } catch {
      setError("Connexion impossible.");
      setTimeout(() => setError(null), 2500);
    } finally {
      setBusy(false);
      setGenLoading(false);
    }
  }, [busy, state, loadTraces, adhoc]);

  /**
   * « 🔄 Rejouer » (écran final, DEV uniquement) : en mode quotidien, efface le
   * match du jour (DELETE /api/session) et recharge ; en mode à la demande /
   * tutoriel, recrée un NOUVEAU match (POST /api/match avec fresh=true) puis
   * recharge. En production, une seule partie quotidienne par jour : le bouton
   * n'est pas rendu pour le quotidien et DELETE /api/session renvoie 403.
   */
  const handleRestart = useCallback(async () => {
    try {
      const res = adhoc
        ? await fetch("/api/match", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(
              tutorial
                ? { tutorial: true, fresh: true }
                : {
                    ...onDemandConfig,
                    distance: onDemandConfig?.showDistance === false ? "0" : "1",
                    fresh: true,
                  },
            ),
          })
        : await fetch("/api/session", { method: "DELETE" });
      if (res.ok) {
        window.location.reload();
      }
    } catch {
      setError("Connexion impossible.");
      setTimeout(() => setError(null), 2500);
    }
  }, [adhoc, tutorial, onDemandConfig]);

  // 🎲 Nouvel itinéraire de test (développement uniquement, DEV_FIXTURE=random,
  // mode quotidien seulement) : le serveur régénère les 3 itinéraires du jour,
  // puis on recharge l'état public.
  const handleReroll = useCallback(async () => {
    if (busy || generating) return;
    setGenerating(true);
    try {
      const res = await fetch("/api/dev/reroll", { method: "POST" });
      if (!res.ok) {
        const json: unknown = await res.json().catch(() => null);
        const message =
          json && typeof json === "object" && "error" in json
            ? String((json as { error: unknown }).error)
            : "Reroll refusé (DEV_FIXTURE=random requis).";
        setError(message);
        setTimeout(() => setError(null), 2500);
        return;
      }
      const challengeRes = await fetch("/api/challenge");
      if (challengeRes.ok) {
        const challenge = (await challengeRes.json()) as PublicChallengeState;
        setState(challenge);
        traceReqRef.current += 1;
        setTraces([]);
        setEndHidden(false);
        setFinalOpen(false);
        setResetKey((k) => k + 1);
      }
    } catch {
      setError("Connexion impossible.");
      setTimeout(() => setError(null), 2500);
    } finally {
      setGenerating(false);
    }
  }, [busy, generating]);

  /**
   * Clic sur la carte en fin de manche : masque le panneau de résultat pour
   * voir le tracé. Match terminé : fermer le panneau classique ouvre le
   * panneau final ; fermer le panneau final ne montre que la carte (les 3
   * itinéraires tracés).
   */
  const handleMapClick = useCallback(() => {
    if (!state || state.status === "ACTIVE") return;
    if (state.matchFinished) {
      if (finalOpen) {
        // Le panneau final était ouvert : on ne montre plus que la carte.
        setFinalOpen(false);
        setEndHidden(true);
      } else {
        // Sortie du panneau classique de la 3e manche → panneau final.
        setEndHidden(true);
        setFinalOpen(true);
      }
    } else {
      setEndHidden(true);
    }
  }, [state, finalOpen]);

  /** Croix ✕ du panneau de manche : même comportement qu'un clic sur la carte. */
  const closeEndPanel = useCallback(() => {
    if (!state || state.status === "ACTIVE") return;
    if (state.matchFinished) {
      setEndHidden(true);
      setFinalOpen(true);
    } else {
      setEndHidden(true);
    }
  }, [state]);

  if (!state) {
    return (
      <div className="dm-wrap">
        <div className="dm-map">
          {error ? (
            <div className="dm-map-msg">{error}</div>
          ) : (
            <LoadingOverlay
              title={adhoc ? "Génération de ta partie…" : "Chargement du défi du jour…"}
              progress={adhoc ? genProgress : null}
            />
          )}
        </div>
      </div>
    );
  }

  // Score potentiel = score standard de l'essai × multiplicateur de
  // l'itinéraire (×1 / ×1,5 / ×2 selon la difficulté, servi par le serveur).
  const potentialScore = Math.round((SCORES[state.attemptCount] ?? 0) * state.routeMultiplier);
  // Essais restants et indicateur « dernier essai » (6 essais max, §1.2).
  const remaining = Math.max(0, 6 - state.attemptCount);
  const isLastAttempt = state.status === "ACTIVE" && remaining === 1;
  const mancheTerminee = state.status !== "ACTIVE";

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
        <span>
          {adhoc
            ? tutorial
              ? "📖 Tutoriel — comment jouer"
              : "🎲 Partie à la demande"
            : `Défi du ${state.date}`}
        </span>
      </header>

      <section className="dm-challenge-bar">
        <span
          className="dm-route-indicator"
          aria-label={`Itinéraire ${state.routeIndex} sur ${state.routeCount}, multiplicateur x${state.routeMultiplier}, destinations possibles : ${formatDestTier(state.destMinPopulation)}`}
          title={`Niveau de difficulté — destinations possibles : ${formatDestTier(state.destMinPopulation)} · score ×${state.routeMultiplier}`}
        >
          🧭 Itinéraire <strong>{state.routeIndex}/{state.routeCount}</strong>
          <strong className="dm-route-mult">×{state.routeMultiplier}</strong>
          <span className="dm-route-tier">🎯 {formatDestTier(state.destMinPopulation)}</span>
        </span>
        <span>
          Départ : <strong>{state.origin.name}</strong> ({state.origin.country})
        </span>
        <span>
          Durée du trajet : <strong>{formatDuration(state.totalDurationMin)}</strong>
        </span>
        <span
          className="dm-attempts"
          aria-label={`Essais : ${state.attemptCount} utilisés sur 6, ${remaining} restant${remaining > 1 ? "s" : ""}`}
        >
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <span
              key={i}
              className={
                "dm-attempt-dot" +
                (i < state.attemptCount ? " used" : "") +
                (i === state.attemptCount && state.status === "ACTIVE" ? " next" : "") +
                (i === 5 ? " last" : "")
              }
              title={
                i < state.attemptCount
                  ? `Essai ${i + 1} utilisé`
                  : i === 5
                    ? "Essai 6 — le dernier"
                    : `Essai ${i + 1}`
              }
            >
              {i + 1}
            </span>
          ))}
          {state.status === "ACTIVE" ? (
            <span className="dm-attempts-label">
              {remaining} restant{remaining > 1 ? "s" : ""}
            </span>
          ) : null}
        </span>
        {isLastAttempt ? (
          <span className="dm-last-attempt" role="alert">
            ⚠️ Dernier essai !
          </span>
        ) : null}
        <span>
          {state.status === "ACTIVE" ? (
            <>
              Score en jeu : <strong>{potentialScore}</strong>
            </>
          ) : (
            <>
              Score : <strong>{state.score}</strong>
            </>
          )}
        </span>
        <span className="dm-total-score" aria-label={`Score total obtenu jusque là : ${state.totalScore} points`}>
          🏆 Total : <strong>{state.totalScore}</strong> pts
        </span>
        <button
          type="button"
          className="dm-theme-toggle"
          onClick={() => chooseTheme(mapTheme === "nuit" ? "jour" : "nuit")}
          title={
            mapTheme === "nuit"
              ? "Passer en mode jour (fond D « Jour papier »)"
              : "Passer en mode nuit (fond A « Nuit étoilée »)"
          }
          aria-label={mapTheme === "nuit" ? "Passer en mode jour" : "Passer en mode nuit"}
        >
          <span
            className="dm-theme-swatch"
            style={{ backgroundColor: getThemeDef(mapTheme === "nuit" ? "jour" : "nuit").swatch }}
          />
          {mapTheme === "nuit" ? "☀️ Jour" : "🌙 Nuit"}
        </button>
        {isDev && !adhoc ? (
          <button
            className="dm-btn dm-reroll"
            type="button"
            onClick={handleReroll}
            disabled={busy || generating}
            title="Générer 3 nouveaux itinéraires de test (DEV_FIXTURE=random)"
          >
            🎲 Nouveaux itinéraires
          </button>

        ) : null}
      </section>

      <div className="dm-grid">
        <GameMap
          origin={state.origin}
          destination={state.destination}
          guesses={state.guesses}
          active={state.status === "ACTIVE" && !busy}
          traces={traces}
          onGuess={handleGuess}
          onMapClick={handleMapClick}
          resetKey={resetKey}
          routeIndex={state.routeIndex}
          mapTheme={mapTheme}
          scope={state.matchScope}
          showDistance={state.showDistance}
        />
        <aside className="dm-panel">
          {error ? (
            <div className="dm-card">
              <p className="dm-hint-body">{error}</p>
            </div>
          ) : null}
          <ClueBoard hints={state.hints} attemptCount={state.attemptCount} />
          <AttemptHistory guesses={state.guesses} showDistance={state.showDistance} />
        </aside>
      </div>

      {/* Panneau de résultat de la manche au CENTRE ; un clic sur la carte
          (onMapClick) ou la croix ✕ le masque. Après le 3e itinéraire, en
          sortir ouvre le panneau de résultat final. */}
      {mancheTerminee && !endHidden && !finalOpen ? (
        <EndScreen
          state={state}
          traces={traces}
          onNext={handleNext}
          nextLabel={
            state.matchFinished ? "🏁 Voir le résultat final" : "Itinéraire suivant →"
          }
          onClose={closeEndPanel}
        />
      ) : null}

      {/* Panneau de résultat FINAL (match terminé). */}
      {state.matchFinished && finalOpen ? (
        <FinalScreen
          state={state}
          onClose={() => setFinalOpen(false)}
          // Production : une seule partie par jour, AUCUN bouton rejouer.
          // Dev : on peut relancer des parties à volonté (DELETE /api/session).
          onRestart={isDev ? handleRestart : undefined}
        />
      ) : null}

      {/* Boutons flottants quand les panneaux sont masqués (carte visible). */}
      {mancheTerminee && !state.matchFinished && endHidden ? (
        <button
          className="dm-end-reopen dm-next-float"
          type="button"
          onClick={handleNext}
        >
          ▶ Itinéraire suivant ({state.routeIndex + 1}/{state.routeCount})
        </button>
      ) : null}
      {state.matchFinished && endHidden && !finalOpen ? (
        <div className="dm-float-actions">
          <button
            className="dm-end-reopen"
            type="button"
            onClick={() => setEndHidden(false)}
          >
            🏁 Résultat de l&apos;itinéraire {state.routeCount}
          </button>
          <button
            className="dm-end-reopen dm-next-float"
            type="button"
            onClick={() => setFinalOpen(true)}
          >
            📊 Résultat final
          </button>
        </div>
      ) : null}

      {/* Écran de chargement UNIQUEMENT pendant la génération de nouveaux
          itinéraires (🎲 reroll) — jamais à chaque tentative de destination. */}
      {generating ? (
        <LoadingOverlay
          title="🎲 Génération de nouveaux itinéraires…"
          sub="Le serveur calcule les 3 itinéraires du jour ; la partie reprendra ensuite."
        />
      ) : null}

      {/* Écran de chargement AVEC progression quand l'itinéraire suivant d'un
          match à la demande n'est pas encore généré (POST /api/match/next en
          attente de génération côté serveur). */}
      {genLoading && state ? (
        <LoadingOverlay
          title={`Génération de l'itinéraire ${state.routeIndex + 1}/${state.routeCount}…`}
          sub="Cet itinéraire est encore en cours de calcul ; la manche démarrera dès qu'il sera prêt."
          progress={genProgress}
        />
      ) : null}

      {/* Panneaux tutoriel (uniquement en mode tutoriel). */}
      {tutorial ? <TutorialPanels state={state} /> : null}
    </div>
  );
}
