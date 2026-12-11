// Configuration d'une partie à la demande (M6) : l'écran d'accueil mène à
// /a-la-demande, où le joueur choisit le périmètre, la difficulté et le
// nombre de tours ; la soumission transmet ces paramètres en query string
// vers /jouer (?scope=…&difficulty=…&rounds=…), que l'écran de jeu lira pour
// lancer le match à la demande correspondant.
//
// Ce fichier ne contient que des formes de données et des fonctions pures :
// aucune logique de jeu (qui reste dans src/server/).

/** Périmètre de la partie à la demande. */
export type OnDemandScope = "europe" | "france";

/** Niveau de difficulté : seuils de population des destinations autorisées. */
export type OnDemandDifficulty = "easy" | "normal" | "hard";

/**
 * Empreinte carbone (choix des modes de transport autorisés) :
 * - "unconstrained" : tous les modes, avion compris (« sans contraintes ») ;
 * - "no-air"        : tous les modes SAUF l'avion (« pas d'avion ») ;
 * - "minimal"       : « empreinte minimale » — train (toute durée) et
 *                     transports en commun de moins de 2 h UNIQUEMENT :
 *                     pas d'avion, pas d'autocar (bus longue distance ≥ 2 h).
 * Le périmètre France impose "minimal" (100 % rail de toute façon) ; l'option
 * n'est sélectionnable que pour le périmètre Europe.
 */
export type CarbonOption = "unconstrained" | "no-air" | "minimal";

/** Nombre de tours (manches) d'une partie à la demande : 3 à 5. */
export const ON_DEMAND_ROUNDS_MIN = 3;
export const ON_DEMAND_ROUNDS_MAX = 5;
export const ON_DEMAND_ROUNDS_OPTIONS: readonly number[] = [3, 4, 5];

export interface OnDemandConfig {
  scope: OnDemandScope;
  difficulty: OnDemandDifficulty;
  rounds: number;
  /** Afficher la distance au but après chaque essai (paramètre de la partie). */
  showDistance: boolean;
  /** Empreinte carbone : modes de transport autorisés (avion / bus longue distance). */
  carbon: CarbonOption;
}

/** Query param « tutoriel » : /jouer?tutoriel=1 lance la partie de démonstration. */
export const TUTORIAL_PARAM = "tutoriel";

/** Seuil de population de la destination pour un niveau de difficulté (M6). */
export function minPopulationForDifficulty(difficulty: OnDemandDifficulty): number {
  if (difficulty === "easy") return 50000;
  if (difficulty === "normal") return 20000;
  return 0;
}

/**
 * Difficultés échelonnées des itinéraires du jeu QUOTIDIEN (slot 1..3) :
 * la difficulté croissante du quotidien n'est rien d'autre que le paramètre
 * `difficulty` d'une partie à la demande, appliqué à chaque manche — une
 * seule table de correspondance (celle-ci), pas deux.
 */
export const SLOT_DIFFICULTIES: readonly OnDemandDifficulty[] = ["easy", "normal", "hard"];

/** Niveau de difficulté de l'itinéraire `slot` (1..3, borné) du quotidien. */
export function difficultyForSlot(slot: number): OnDemandDifficulty {
  const i = Math.min(Math.max(Math.trunc(slot) - 1, 0), SLOT_DIFFICULTIES.length - 1);
  return SLOT_DIFFICULTIES[i] ?? "normal";
}

/** Vrai si les search params demandent le tutoriel (/jouer?tutoriel=1). */
export function isTutorialParam(
  search: Record<string, string | string[] | undefined>,
): boolean {
  return one(search[TUTORIAL_PARAM]) === "1";
}

/** Vrai si les search params demandent une partie à la demande (ou le tutoriel). */
export function hasOnDemandParams(
  search: Record<string, string | string[] | undefined>,
): boolean {
  return (
    TUTORIAL_PARAM in search ||
    "scope" in search ||
    "difficulty" in search ||
    "rounds" in search ||
    "distance" in search ||
    "carbon" in search
  );
}

export const ON_DEMAND_DEFAULTS: OnDemandConfig = {
  scope: "europe",
  difficulty: "normal",
  rounds: ON_DEMAND_ROUNDS_MIN,
  showDistance: true,
  carbon: "unconstrained",
};

export const SCOPE_OPTIONS: readonly {
  value: OnDemandScope;
  label: string;
  desc: string;
}[] = [
  {
    value: "europe",
    label: "Europe",
    desc: "Départ en France, destination en Europe, train et avion possibles.",
  },
  {
    value: "france",
    label: "France",
    desc: "Départ et arrivée en France, 100 % train — empreinte minimale imposée",
  },
];

/** Options d'empreinte carbone affichées dans le formulaire. */
export const CARBON_OPTIONS: readonly {
  value: CarbonOption;
  label: string;
  desc: string;
}[] = [
  { value: "unconstrained", label: "Sans contraintes", desc: "Tous les modes de transport, avion compris." },
  { value: "no-air", label: "Pas d'avion", desc: "Tous les modes sauf l'avion." },
  {
    value: "minimal",
    label: "Empreinte minimale",
    desc: "Train et transports en commun de moins de 2 h uniquement — pas d'avion, pas d'autocar.",
  },
];

/**
 * Empreinte carbone EFFECTIVE d'une config : le périmètre France impose
 * « empreinte minimale » (100 % rail) ; l'option n'est sélectionnable que
 * pour l'Europe.
 */
export function carbonForScope(scope: OnDemandScope, carbon: CarbonOption): CarbonOption {
  return scope === "france" ? "minimal" : carbon;
}

/** Même seuils que la partie quotidienne (minPopulationForSlot). */
export const DIFFICULTY_OPTIONS: readonly {
  value: OnDemandDifficulty;
  label: string;
  /** Seuil de population de la destination. */
  minPopulation: number;
  desc: string;
}[] = [
  { value: "easy", label: "Facile", minPopulation: 50000, desc: "Destinations ≥ 50 000 hab." },
  { value: "normal", label: "Normal", minPopulation: 20000, desc: "Destinations ≥ 20 000 hab." },
  { value: "hard", label: "Difficile", minPopulation: 0, desc: "Destinations ≥ 5 000 hab." },
];

/** Sérialise la config en query string pour /jouer (?scope=…&difficulty=…&rounds=…&distance=…&carbon=…). */
export function serializeOnDemandParams(config: OnDemandConfig): string {
  const params = new URLSearchParams();
  params.set("scope", config.scope);
  params.set("difficulty", config.difficulty);
  params.set("rounds", String(config.rounds));
  params.set("distance", config.showDistance ? "1" : "0");
  params.set("carbon", carbonForScope(config.scope, config.carbon));
  return params.toString();
}

function one(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

/**
 * Normalise le body JSON de POST /api/match en config : le client envoie la
 * config telle quelle (`showDistance` en boolean), tandis que parseOnDemandParams
 * attend la forme query string (`distance=0/1`) — les deux sont acceptées.
 */
export function matchBodyToConfig(body: Record<string, unknown>): OnDemandConfig {
  const config = parseOnDemandParams(body as Record<string, string | string[] | undefined>);
  if (typeof body.showDistance === "boolean") config.showDistance = body.showDistance;
  if (typeof body.distance === "string" && body.distance === "0") config.showDistance = false;
  return config;
}

/**
 * Lit la config à la demande depuis des search params (Record<string,
 * string | string[] | undefined>, p. ex. searchParams de Next). Toute valeur
 * absente ou invalide retombe sur les défauts — jamais d'erreur.
 */
export function parseOnDemandParams(
  search: Record<string, string | string[] | undefined>,
): OnDemandConfig {
  const scopeRaw = one(search.scope);
  const scope: OnDemandScope = scopeRaw === "france" ? "france" : "europe";

  const difficultyRaw = one(search.difficulty);
  const difficulty: OnDemandDifficulty =
    difficultyRaw === "easy" || difficultyRaw === "hard" ? difficultyRaw : "normal";

  const roundsRaw = Number(one(search.rounds));
  const rounds = Number.isInteger(roundsRaw)
    ? Math.min(ON_DEMAND_ROUNDS_MAX, Math.max(ON_DEMAND_ROUNDS_MIN, roundsRaw))
    : ON_DEMAND_DEFAULTS.rounds;

  // distance=0 masque la distance au but ; toute autre valeur (ou absence) l'affiche.
  const showDistance = one(search.distance) !== "0";

  const carbonRaw = one(search.carbon);
  const carbon: CarbonOption =
    carbonRaw === "no-air" || carbonRaw === "minimal" ? carbonRaw : "unconstrained";

  return { scope, difficulty, rounds, showDistance, carbon: carbonForScope(scope, carbon) };
}
