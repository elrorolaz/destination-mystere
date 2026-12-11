// Suivi de progression de la GÉNÉRATION des itinéraires (UX) : pendant qu'un
// itinéraire est calculé (création d'un match à la demande, remplissage
// arrière-plan des manches suivantes, passage à la manche suivante), le client
// interroge GET /api/match/progress pour afficher l'étape en cours, une barre
// de progression et une estimation du temps restant.
//
// L'ETA est « réaliste » : durée moyenne observée par libellé d'étape (toutes
// générations confondues, moyenne glissante en mémoire), et non une valeur
// fantaisiste. Sans historique : 2 s par étape restante.

import { db } from "../lib/db.ts";

/** Progression d'une génération, telle que servie au client. */
export interface GenerationProgress {
  /** "create" (route 1 à la création du match) | "fill" (manches 2..N en arrière-plan). */
  phase: "create" | "fill";
  /** Libellé de l'étape courante (null si terminée). */
  step: string | null;
  stepIndex: number;
  totalSteps: number;
  /** 0..100. */
  percent: number;
  /** Estimation du temps restant (ms), null si inconnue. */
  etaMs: number | null;
  elapsedMs: number;
  done: boolean;
  failed: boolean;
  error?: string;
}

interface ProgressState {
  key: string;
  phase: "create" | "fill";
  steps: string[];
  stepIndex: number;
  done: boolean;
  failed: boolean;
  error?: string;
  startedAt: number;
  updatedAt: number;
}

/** Progrès en cours, par clé ("create:<guestKey>" ou "<matchId>"). */
const progressByKey = new Map<string, ProgressState>();

/** Durées observées par libellé d'étape : { totalMs, count } (moyenne glissante). */
const stepStats = new Map<string, { totalMs: number; count: number }>();

/** Durée supposée d'une étape sans historique (ms). */
const DEFAULT_STEP_MS = 2000;

/** Clé de progression pour la création de la route 1 d'un invité. */
export function createProgressKey(guestKey: string): string {
  return "create:" + guestKey;
}

function avgStepMs(label: string): number {
  const s = stepStats.get(label);
  return s && s.count > 0 ? s.totalMs / s.count : DEFAULT_STEP_MS;
}

function toPublic(p: ProgressState, now: number): GenerationProgress {
  const elapsedMs = Math.max(0, now - p.startedAt);
  let etaMs: number | null = null;
  if (!p.done && !p.failed) {
    let remaining = 0;
    for (let i = p.stepIndex; i < p.steps.length; i++) remaining += avgStepMs(p.steps[i]!);
    etaMs = Math.round(remaining);
  }
  return {
    phase: p.phase,
    step: p.done || p.failed ? null : (p.steps[p.stepIndex] ?? null),
    stepIndex: p.stepIndex,
    totalSteps: p.steps.length,

    percent: p.steps.length === 0 ? 100 : Math.min(100, Math.round((p.stepIndex / p.steps.length) * 100)),
    etaMs,
    elapsedMs,
    done: p.done,
    failed: p.failed,
    ...(p.error ? { error: p.error } : {}),
  };
}

/** Démarre une progression (étapes connues à l'avance). */
export function beginProgress(key: string, phase: "create" | "fill", steps: readonly string[]): void {
  const now = Date.now();
  progressByKey.set(key, {
    key,
    phase,
    steps: [...steps],
    stepIndex: 0,
    done: false,
    failed: false,
    startedAt: now,
    updatedAt: now,
  });
}

/** Passe à l'étape `index` (enregistre la durée de l'étape précédente). */
export function setProgressStep(key: string, index: number): void {
  const p = progressByKey.get(key);
  if (!p || p.done || p.failed) return;
  const now = Date.now();
  if (p.stepIndex < p.steps.length) {
    const label = p.steps[p.stepIndex]!;
    const s = stepStats.get(label) ?? { totalMs: 0, count: 0 };
    s.totalMs += now - p.updatedAt;
    s.count += 1;
    stepStats.set(label, s);
  }
  p.stepIndex = Math.min(index, p.steps.length);
  p.updatedAt = now;
}

/** Marque la progression terminée (on la conserve un moment pour le polling). */
export function finishProgress(key: string): void {
  const p = progressByKey.get(key);
  if (!p) return;
  setProgressStep(key, p.steps.length);
  p.done = true;
  p.updatedAt = Date.now();
  // Nettoyage différé : le client peut poller une dernière fois « terminé ».
  setTimeout(() => {
    if (progressByKey.get(key)?.done) progressByKey.delete(key);
  }, 60_000);
}

/** Marque la progression en échec. */
export function failProgress(key: string, error: string): void {
  const p = progressByKey.get(key);
  if (!p) return;
  p.failed = true;
  p.error = error;
  p.updatedAt = Date.now();
  setTimeout(() => {
    if (progressByKey.get(key)?.failed) progressByKey.delete(key);
  }, 60_000);
}

/** Progression courante d'une clé, ou null. */
export function getProgress(key: string): GenerationProgress | null {
  const p = progressByKey.get(key);
  return p ? toPublic(p, Date.now()) : null;
}

/** Payload de GET /api/match/progress pour un invité. */
export interface ProgressPayload extends Omit<GenerationProgress, "phase"> {
  /** "create" | "fill" | "idle" — idle : aucune génération en cours. */
  phase: "create" | "fill" | "idle";
  /** Itinéraires déjà stockés du match actif / en cours de création. */
  routesReady: number;
  rounds: number;
}

/**
 * Payload de progression pour un invité : la création de route 1 si elle est
 * en cours, sinon le remplissage arrière-plan du match actif, sinon idle.
 * `routesReady`/`rounds` disent au client si la manche suivante est déjà prête.
 */
export async function buildProgressPayload(guestKey: string): Promise<ProgressPayload> {
  const create = getProgress(createProgressKey(guestKey));
  if (create && !create.done && !create.failed) {
    return { ...create, routesReady: 0, rounds: 0 };
  }
  // Même requête que getActiveAdHocSession (reproduite ici pour éviter un
  // cycle d'imports game-service ↔ ad-hoc-fill ↔ generation-progress).
  const session = await db.gameSession.findFirst({
    where: { guestKey, matchMode: "ON_DEMAND", status: "ACTIVE" },
    orderBy: { startedAt: "desc" },
    include: { adHocMatch: true },
  });
  const match = session?.adHocMatch ?? null;
  if (match) {
    const fill = getProgress(match.id);
    const routes = (match.routes ?? []) as unknown as unknown[];
    if (fill && !fill.done && !fill.failed) {
      return { ...fill, routesReady: routes.length, rounds: match.rounds };
    }
    return {
      phase: "idle",
      step: null,
      stepIndex: 0,
      totalSteps: 0,
      percent: 100,
      etaMs: null,
      elapsedMs: 0,
      done: true,
      failed: false,
      routesReady: routes.length,
      rounds: match.rounds,
    };
  }
  return {
    phase: "idle",
    step: null,
    stepIndex: 0,
    totalSteps: 0,
    percent: 100,
    etaMs: null,
    elapsedMs: 0,
    done: true,
    failed: false,
    routesReady: 0,
    rounds: 0,
  };
}
