// Planner d'itinéraires (M2, spécification §6.3) — version « réels ».
//
//   - candidat A : porte-à-porte 100 % transports en commun, calculé par le
//     ROUTEUR (Transitous/MOTIS par défaut : vrais horaires GTFS, aucune clé) ;
//   - candidat B : DÉPART → AÉROPORT A → (vol A→B) → AÉROPORT B → ARRIVÉE,
//     où A et B sont les aéroports INTERNATIONAUX les plus proches de chaque
//     extrémité (dataset filtré large_airport) ; les deux tronçons au sol
//     sont calculés par le même routeur puis concaténés avec le vol ;
//   - le plus « optimal » gagne (durée + pénalité de correspondance) ;
//   - le journey retenu est VÉRIFIÉ (verify.ts : existence réelle de chaque
//     leg à son horaire + arrêts intermédiaires + optimalité) avant d'être
//     proposé au jeu.
//
// Un trajet France → France reste 100 % ferroviaire (jamais d'avion interne) :
// le candidat avion n'est construit que si les deux pays diffèrent.
//
// Plus d'estimation paramétrique fantaisiste : si le routeur ne renvoie rien,
// on lève une erreur et la génération quotidienne réessaie une autre paire
// (puis retombe sur le fixture, §6.5).

import { haversineKm } from "../../lib/geo/haversine.ts";
import { parisDateKey } from "../../lib/paris-date.ts";
import {
  airlineForCountry,
  airportCityLabel,
  majorAirportFor,
  estimateFlightDurationMin,
  type AirportPick,
} from "./flights.ts";
import { defaultRouter, type Router, type TransitEndpoint } from "./router.ts";
import {
  itineraryScore,
  itineraryToSegments,
  kindOfLeg,
  parisTimeIso,
  selectItinerary,
  type RouterItinerary,
  type RouterLeg,
} from "./transitous.ts";
import { routeVerifyEnabled, verifyJourney, type VerificationReport } from "./verify.ts";
import { mergeEdgeConnections, removeLoops } from "./cleanup.ts";
import type { Journey } from "./types.ts";

export interface PlanOptions {
  router?: Router;
  airports?: readonly AirportPick[];
  dateKey?: string;
  /** Instant ISO de départ (défaut : 08:00 Europe/Paris le jour du défi). */
  timeIso?: string;
  numItineraries?: number;
  /** Distance min origine→destination pour envisager l'avion (km). */
  minAirKm?: number;
  /** Distance de vol min entre les deux aéroports retenus (km). */
  minFlightKm?: number;
  /** Portée max de recherche de l'aéroport majeur de départ (km). */
  originAirportKm?: number;
  /** Portée max de recherche de l'aéroport majeur d'arrivée (km). */
  destAirportKm?: number;
  /** false = itinéraire 100 % terrestre : le candidat avion n'est pas construit. */
  allowAir?: boolean;
  /**
   * true = « empreinte minimale » : seuls les trains (rail, toute durée —
   * traverser l'Europe en train reste possible) et les transports en commun
   * de COURTE DURÉE sont retenus. Sont exclus des itinéraires :
   *  - tout leg NON ferroviaire (bus, autocar, ferry…) de LONG_LEG_MIN_MIN
   *    (2 h) ou plus — un FlixBus de 5 h ne peut donc plus passer ;
   *  - tout leg BUS de plus de LONG_BUS_MIN_KM à vol d'oiseau (car interurbain),
   *    même s'il dure moins de 2 h.
   * Les bus/métro/tram de ville (< 2 h) restent autorisés.
   */
  excludeLongBus?: boolean;
  /** Désactive la vérification (tests). */
  verify?: boolean;
  /** Timeout par appel routeur (ms) — borner la planification dans un délai global. */
  callTimeoutMs?: number;
  /** Deadline global de la planification (epoch ms) : dépassée → erreur « délai dépassé ». */
  deadline?: number;
  /** Callback de phase pour l'affichage de progression (UX écran de chargement). */
  onPhase?: (phase: "plan" | "air" | "verify") => void;
}

export interface PlannedJourney {
  journey: Journey;
  source: string;
  candidates: number;
  verified: VerificationReport;
}

function connectionLeg(name: string, coord: [number, number], durationMin: number, label: string): RouterLeg {
  return {
    mode: "WALK",
    kind: "connection",
    modeDetail: label,
    lineOrCarrier: "",
    from: name,
    to: name,
    fromCoord: coord,
    toCoord: coord,
    durationMin,
    startTime: "",
    endTime: "",
    intermediateStops: [],
  };
}

/** Un leg BUS de plus de 50 km à vol d'oiseau est un bus LONGUE DISTANCE (car). */
export const LONG_BUS_MIN_KM = 50;

/**
 * Durée (min) à partir de laquelle un tronçon NON ferroviaire est « longue
 * distance » en empreinte minimale : 2 h de trajet. Un train (rail) n'est
 * JAMAIS concerné, quelle que soit sa durée (traverser l'Europe en train).
 */
export const LONG_LEG_MIN_MIN = 120;

/** true si le leg est un bus longue distance à vol d'oiseau (BUS > LONG_BUS_MIN_KM). */
export function isLongBusLeg(l: RouterLeg): boolean {
  return (
    (l.mode ?? "").toUpperCase() === "BUS" &&
    haversineKm(l.fromCoord[0], l.fromCoord[1], l.toCoord[0], l.toCoord[1]) > LONG_BUS_MIN_KM
  );
}

/**
 * true si le leg est un tronçon « longue distance » interdit en empreinte
 * minimale : tout leg non ferroviaire (hors correspondance et avion) de
 * LONG_LEG_MIN_MIN (2 h) ou plus — autocar FlixBus de 5 h, long ferry… — ou
 * un bus de plus de LONG_BUS_MIN_KM à vol d'oiseau.
 */
export function isLongDistanceLeg(l: RouterLeg): boolean {
  if (l.kind === "connection" || l.kind === "air" || l.kind === "rail") return false;
  if (l.durationMin >= LONG_LEG_MIN_MIN) return true;
  return isLongBusLeg(l);
}

/** true si l'itinéraire emprunte un bus longue distance (leg BUS > LONG_BUS_MIN_KM). */
export function hasLongBusLeg(it: RouterItinerary): boolean {
  return it.legs.some(isLongBusLeg);
}

/** true si l'itinéraire emprunte un tronçon longue distance interdit en empreinte minimale. */
export function hasLongDistanceLeg(it: RouterItinerary): boolean {
  return it.legs.some(isLongDistanceLeg);
}

/** Filtre les itinéraires interdits en empreinte minimale (train + courte distance seuls). */
function withoutLongDistance(itineraries: RouterItinerary[]): RouterItinerary[] {
  return itineraries.filter((it) => !hasLongDistanceLeg(it));
}

/** Accès aéroport absurde (garde-fou) : > 4 h, plus de 3 tronçons de transport, ou AUCUN leg. */
function absurdAccess(it: RouterItinerary | null): boolean {
  return (
    !it ||
    it.legs.length === 0 ||
    it.durationMin > 240 ||
    it.legs.filter((l) => l.kind !== "connection").length > 3
  );
}

/**
 * Candidats de point de planification pour un aéroport : d'abord son ARRÊT
 * (STOP géocodé par nom — les coordonnées brutes de la piste peuvent être hors
 * du rayon de snap du routeur), puis la gare de sa ville-hub (repli réaliste
 * quand l'aérogare elle-même ne route pas bien, ex. Bari → Barletta en bus).
 */
async function airportEndpointCandidates(
  router: Router & { geocode?: (text: string, preferStop?: boolean) => Promise<TransitEndpoint | null> },
  a: AirportPick,
): Promise<TransitEndpoint[]> {
  const out: TransitEndpoint[] = [];
  if (router.geocode) {
    const stop = await router.geocode(a.name, true);
    if (stop) out.push({ ...stop, country: a.countryCode });
    const hub = await router.geocode(a.hubCity || a.city, true);
    if (hub && !out.some((o) => o.lat === hub.lat && o.lng === hub.lng)) {
      out.push({ ...hub, country: a.countryCode });
    }
  }
  if (out.length === 0) {
    out.push({ name: a.name, lat: a.lat, lng: a.lng, country: a.countryCode });
  }
  return out;
}

/**
 * Tronçons au sol ORIGINE → AÉROPORT A (méthode de calcul d'itinéraire
 * appliquée une 1ʳᵉ fois). Termine à l'aérogare (navette estimée si le
 * routeur s'est arrêté à la gare de la ville-hub).
 */
async function accessToAirport(
  router: Router & { geocode?: (text: string, preferStop?: boolean) => Promise<TransitEndpoint | null> },
  origin: TransitEndpoint,
  airport: AirportPick,
  timeIso: string,
  timeoutMs?: number,
  excludeLongBus = false,
): Promise<RouterLeg[] | null> {
  const label = airportCityLabel(airport) + " (" + airport.iata + ")";
  const coord: [number, number] = [airport.lat, airport.lng];
  // Les candidats (arrêt d'aéroport, gare du hub) sont testés EN PARALLÈLE :
  // on garde le PREMIER de l'ordre initial qui donne un accès non absurde
  // (sémantique identique à la boucle séquentielle, mais un seul aller-retour
  // routeur au lieu de deux quand le 1ᵉʳ candidat échoue).
  const candidates = await airportEndpointCandidates(router, airport);
  const results = await Promise.all(
    candidates.map(async (ep) => {
      const plans = await router.plan(origin, ep, timeIso, 5, timeoutMs);
      const best = selectItinerary(excludeLongBus ? withoutLongDistance(plans) : plans);
      if (best && !absurdAccess(best)) {
        const legs = [...best.legs];
        const endPt = lastPointOf(best);
        const gap = haversineKm(endPt.coord[0], endPt.coord[1], coord[0], coord[1]);
        if (gap > 3) legs.push(shuttleLeg(endPt.name, endPt.coord, label, coord, gap));
        return legs;
      }
      return null;
    }),
  );
  return results.find((r) => r !== null) ?? null;
}

/**
 * Tronçons au sol AÉROPORT B → ARRIVÉE (méthode de calcul appliquée une
 * 2ᵉ fois). Démarre à l'aérogare (navette estimée si nécessaire).
 */
async function accessFromAirport(
  router: Router & { geocode?: (text: string, preferStop?: boolean) => Promise<TransitEndpoint | null> },
  airport: AirportPick,
  dest: TransitEndpoint,
  timeIso: string,
  timeoutMs?: number,
  excludeLongBus = false,
): Promise<RouterLeg[] | null> {
  const label = airportCityLabel(airport) + " (" + airport.iata + ")";
  const coord: [number, number] = [airport.lat, airport.lng];
  // Même parallélisation que accessToAirport (premier candidat valide, ordre conservé).
  const candidates = await airportEndpointCandidates(router, airport);
  const results = await Promise.all(
    candidates.map(async (ep) => {
      const plans = await router.plan(ep, dest, timeIso, 5, timeoutMs);
      const best = selectItinerary(excludeLongBus ? withoutLongDistance(plans) : plans);
      if (best && !absurdAccess(best)) {
        const legs = [...best.legs];
        const startPt = firstPointOf(best);
        const gap = haversineKm(coord[0], coord[1], startPt.coord[0], startPt.coord[1]);
        if (gap > 3) legs.unshift(shuttleLeg(label, coord, startPt.name, startPt.coord, gap));
        return legs;
      }
      return null;
    }),
  );
  return results.find((r) => r !== null) ?? null;
}

/**
 * Navette aéroport estimée (bus) quand le routeur ne dessert pas l'arrêt
 * d'aéroport lui-même : il s'arrête à la gare de la ville (ex. Nantes gare)
 * et il faut encore rejoindre la aérogare (ex. Tan'Air vers NTE). Leg « urban »
 * honnête : le vol lui-même est estimé (§5.2), l'accès est au mieux réel.
 */
function shuttleLeg(
  fromName: string,
  fromCoord: [number, number],
  toName: string,
  toCoord: [number, number],
  km: number,
): RouterLeg {
  const durationMin = Math.max(5, Math.round((km / 30) * 60) + 5);
  // Une navette de 2 h ou plus est un autocar (bus longue distance).
  const kind = kindOfLeg("BUS", "Bus", durationMin);
  return {
    mode: "BUS",
    kind,
    modeDetail: kind === "intercity_bus" ? "Autocar" : "Bus",
    lineOrCarrier: "Navette aéroport",
    from: fromName,
    to: toName,
    fromCoord,
    toCoord,
    durationMin,
    startTime: "",
    endTime: "",
    intermediateStops: [],
    estimated: true, // pas rejouable tel quel contre le GTFS (vérification : chaîne seulement)
  };
}

/** Dernier point RÉEL atteint par un itinéraire (en ignorant les pseudo-lieux END). */
function lastPointOf(it: RouterItinerary): { name: string; coord: [number, number] } {
  for (let i = it.legs.length - 1; i >= 0; i--) {
    const l = it.legs[i]!;
    if (l.to && l.to !== "END") return { name: l.to, coord: l.toCoord };
  }
  const last = it.legs[it.legs.length - 1];
  return { name: last?.to ?? "", coord: last?.toCoord ?? [0, 0] };
}

/** Premier point RÉEL d'un itinéraire (en ignorant les pseudo-lieux START). */
function firstPointOf(it: RouterItinerary): { name: string; coord: [number, number] } {
  for (let i = 0; i < it.legs.length; i++) {
    const l = it.legs[i]!;
    if (l.from && l.from !== "START") return { name: l.from, coord: l.fromCoord };
  }
  const first = it.legs[0];
  return { name: first?.from ?? "", coord: first?.fromCoord ?? [0, 0] };
}

function airLeg(
  flight: { from: string; to: string; fromCoord: [number, number]; toCoord: [number, number]; durationMin: number },
  carrier: string,
): RouterLeg {
  return {
    mode: "AIR",
    kind: "air",
    modeDetail: "Avion",
    lineOrCarrier: carrier,
    from: flight.from,
    to: flight.to,
    fromCoord: flight.fromCoord,
    toCoord: flight.toCoord,
    durationMin: flight.durationMin,
    startTime: "",
    endTime: "",
    intermediateStops: [],
  };
}

/**
 * Planifie et vérifie l'itinéraire entre deux villes.
 * Lance une erreur si aucun itinéraire réaliste n'existe (le routeur est la
 * seule source de vérité ; pas de génération synthétique ici).
 */
export async function planJourney(
  origin: TransitEndpoint,
  dest: TransitEndpoint,
  opts: PlanOptions = {},
): Promise<PlannedJourney> {
  const router = opts.router ?? defaultRouter();
  const dateKey = opts.dateKey ?? parisDateKey();
  const timeIso = opts.timeIso ?? parisTimeIso(dateKey, "08:00");
  const airports = opts.airports ?? [];
  const minAirKm = opts.minAirKm ?? 450;
  const minFlightKm = opts.minFlightKm ?? 400;
  const originAirportKm = opts.originAirportKm ?? 200;
  const destAirportKm = opts.destAirportKm ?? 300;
  const numItineraries = opts.numItineraries ?? 8;
  const allowAir = opts.allowAir ?? true;

  // Borne de temps : chaque appel routeur reçoit min(callTimeoutMs, temps
  // restant avant la deadline) comme timeout, et chaque étape vérifie la
  // deadline — la planification entière tient ainsi dans opts.deadline.
  const deadline = opts.deadline;
  const remainingMs = (): number => (deadline ? deadline - Date.now() : Infinity);
  const callTimeout = (): number | undefined => {
    const r = remainingMs();
    if (r <= 0) throw new Error("planner : délai de génération dépassé");
    if (opts.callTimeoutMs != null) return Math.max(1, Math.min(opts.callTimeoutMs, Math.floor(r)));
    return r === Infinity ? undefined : Math.max(1, Math.floor(r));
  };

  /** Construit le journey d'un itinéraire + lance sa vérification (promise). */
  const journeyAndVerify = (
    it: RouterItinerary,
  ): { journey: Journey; verified: Promise<VerificationReport> } => {
    const rawSegments = itineraryToSegments(it);
    const journey: Journey = {
      totalDurationMin: rawSegments.reduce((a, s) => a + s.durationMin, 0),
      segments: rawSegments,
    };
    let verified: Promise<VerificationReport>;
    // opts.verify === false (tests) OU DISABLE_ROUTE_VERIFY=1 (désactivation
    // sans supprimer le code) → vérification court-circuitée.
    if (opts.verify === false || !routeVerifyEnabled()) {
      verified = Promise.resolve({ ok: true, reasons: [] } as VerificationReport);
    } else {
      opts.onPhase?.("verify");
      // Le plan direct origine→destination est réutilisé pour le contrôle
      // d'optimalité : un appel routeur de moins par paire essayée.
      verified = verifyJourney(journey, { origin, dest }, router, timeIso, airports, {
        directItineraries: direct,
        callTimeoutMs: opts.callTimeoutMs,
        deadline,
      });
    }
    return { journey, verified };
  };

  // --- Candidat A : direct porte-à-porte (réel, GTFS).
  // Un itinéraire SANS leg ne décrit aucun trajet : écarté d'emblée (sinon il
  // pouvait être retenu et produire un journey vide / une navette depuis [0,0]).
  opts.onPhase?.("plan");
  const excludeLongBus = opts.excludeLongBus ?? false;
  let direct = (await router.plan(origin, dest, timeIso, numItineraries, callTimeout())).filter(
    (it) => it.legs.length > 0,
  );
  // Empreinte minimale : aucun tronçon longue distance (autocar ≥ 2 h, bus
  // > 50 km…) dans les candidats retenus — train et courte distance seuls.
  if (excludeLongBus) direct = withoutLongDistance(direct);
  const directBest = selectItinerary(direct);
  let candidates = direct.length;
  // La vérification du candidat direct DÉMARRE tout de suite, en parallèle de
  // la construction du candidat avion : quand le direct gagne (cas fréquent),
  // on économise une étape entière sur le chemin critique.
  let chosen = directBest ? journeyAndVerify(directBest) : null;

  // --- Candidat B : départ → aéroport A → vol A→B → aéroport B → arrivée.
  // A = aéroport international MAJEUR le plus proche du DÉPART, B = le plus
  // proche de l'ARRIVÉE (jamais un petit aérodrome régional). Les tronçons au
  // sol sont planifiés par le routeur (GTFS) puis concaténés : la méthode de
  // calcul d'itinéraire est appliquée deux fois, une par accès aéroport.
  // Jamais de vol France → France.
  const km = haversineKm(origin.lat, origin.lng, dest.lat, dest.lng);
  const sameCountry = Boolean(origin.country && dest.country && origin.country === dest.country);
  if (allowAir && km >= minAirKm && !sameCountry && airports.length > 0) {
    opts.onPhase?.("air");
    const fromA = majorAirportFor(origin, airports, originAirportKm);
    const toA = majorAirportFor(dest, airports, destAirportKm);
    if (fromA && toA && fromA.iata !== toA.iata) {
      const flightKm = haversineKm(fromA.lat, fromA.lng, toA.lat, toA.lng);
      if (flightKm >= minFlightKm) {
        // Accès aéroports : la méthode de calcul d'itinéraire est appliquée
        // DEUX FOIS — origine → aérogare A, puis aérogare B → arrivée.
        const [outLegs, inLegs] = await Promise.all([
          accessToAirport(router, origin, fromA, timeIso, callTimeout(), excludeLongBus),
          accessFromAirport(router, toA, dest, timeIso, callTimeout(), excludeLongBus),
        ]);
        if (outLegs && inLegs) {
          const flight = {
            from: airportCityLabel(fromA) + " (" + fromA.iata + ")",
            to: airportCityLabel(toA) + " (" + toA.iata + ")",
            fromCoord: [fromA.lat, fromA.lng] as [number, number],
            toCoord: [toA.lat, toA.lng] as [number, number],
            durationMin: estimateFlightDurationMin(flightKm),
          };
          const legs: RouterLeg[] = [
            ...outLegs,
            connectionLeg(flight.from, flight.fromCoord, 60, "Enregistrement et embarquement"),
            airLeg(flight, airlineForCountry(dest.country ?? toA.countryCode)),
            connectionLeg(flight.to, flight.toCoord, 15, "Correspondance"),
            ...inLegs,
          ];
          candidates += 2;
          const airItin: RouterItinerary = {
            durationMin: legs.reduce((a, l) => a + l.durationMin, 0),
            transfers:
              outLegs.filter((l) => l.kind === "connection").length +
              inLegs.filter((l) => l.kind === "connection").length +
              1,
            startTime: outLegs[0]?.startTime ?? timeIso,
            endTime: inLegs[inLegs.length - 1]?.endTime ?? timeIso,
            legs,
          };
          if (!directBest || itineraryScore(airItin) < itineraryScore(directBest)) {
            chosen = journeyAndVerify(airItin);
          }
        }
      }
    }
  }

  if (!chosen) {
    throw new Error(
      "planner : aucun itinéraire réaliste " + origin.name + " → " + dest.name + " (routeur " + router.name + ")",
    );
  }

  const verified = await chosen.verified;
  const journey = chosen.journey;

  // Nettoyage APRÈS vérification (la vérif rejoue chaque leg tel quel, les
  // correspondances de bordure comprises) : les legs à pied de 1–2 min en
  // début/fin (START → gare, gare → END) sont fondus dans le premier/dernier
  // tronçon de transport — le trajet affiché reste portes-à-portes.
  journey.segments = mergeEdgeConnections(journey.segments);
  // Check final anti aller-retour : si une étape intermédiaire apparaît deux
  // fois, tout ce qui est entre les occurrences est supprimé (un détour en
  // boucle ne doit jamais gonfler la durée du trajet servi au jeu).
  journey.segments = removeLoops(journey.segments);
  journey.totalDurationMin = journey.segments.reduce((a, s) => a + s.durationMin, 0);

  return { journey, source: router.name, candidates, verified };
}
