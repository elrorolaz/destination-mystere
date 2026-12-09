// Progression de la génération d'itinéraires, telle que servie par
// GET /api/match/progress (type client miroir du payload serveur).

export interface GenerationProgress {
  /** "create" (route 1 à la création du match) | "fill" (manches 2..N) | "idle". */
  phase: "create" | "fill" | "idle";
  /** Libellé de l'étape courante (null si aucune génération en cours). */
  step: string | null;
  stepIndex: number;
  totalSteps: number;
  /** 0..100. */
  percent: number;
  /** Estimation du temps restant en ms (null si inconnue). */
  etaMs: number | null;
  elapsedMs: number;
  done: boolean;
  failed: boolean;
  error?: string;
  /** Itinéraires déjà stockés / nombre de manches du match. */
  routesReady: number;
  rounds: number;
}

/** Formate l'ETA en « environ X s » / « moins d'une seconde ». */
export function formatEta(etaMs: number | null): string {
  if (etaMs == null) return "";
  if (etaMs < 1000) return "moins d'une seconde restante";
  const s = Math.round(etaMs / 1000);
  return `environ ${s} s restante${s > 1 ? "s" : ""}`;
}
