// Client Transitous (MOTIS) — planification d'itinéraires RÉELS sans clé API.
//
//   https://api.transitous.org  (projet ouvert, données GTFS Europe + OSM)
//   GET /api/v1/plan?fromPlace=lat,lon&toPlace=lat,lon&time=ISO&numItineraries=N
//
// Les itinéraires proposés sont de VRAIS horaires (GTFS) : chaque leg porte
// son mode, sa ligne (routeShortName), sa compagnie (agencyName), ses arrêts
// intermédiaires et ses coordonnées — ce qui rend l'itinéraire vérifiable
// (voir verify.ts) et traçable sur les vraies voies (legGeometry disponible).
//
// Critère de choix « optimal » : score = durée + PÉNALTY × correspondances
// (une correspondance coûte ~30 min réels de marche/attente, souvent
// sous-estimés par les durées GTFS). Ex. Rennes → Mantes-la-Jolie :
// TGV + Transilien N (1 correspondance) l'emporte sur métro + ligne J (2).

import { haversineKm } from "../../lib/geo/haversine.ts";
import { sanitizeLatLngs } from "../../lib/geo/points.ts";
import { normalizeLineLabel } from "./line-names.ts";
import { decodePolyline } from "./polyline.ts";
import type { JourneySegment } from "./types.ts";

export const TRANSITOUS_BASE_URL = "https://api.transitous.org";
/** Pénalité par correspondance dans le score de choix (minutes). */
export const TRANSFER_PENALTY_MIN = 30;
// PAS de timeout par défaut sur l'API transitous : une requête lente vaut
// mieux qu'un abort à 20 s suivi d'un nouvel essai sur une autre paire (qui
// remettait l'écran de chargement à zéro). Seul un timeout explicite
// (paramètre de plan(), ou deadline de génération) peut annuler le fetch.
/** Certains proxys bloquent le fetch Node sans User-Agent navigateur (403). */
const BROWSER_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36";

export interface TransitEndpoint {
  name: string;
  lat: number;
  lng: number;
  /** Code pays ISO 2 lettres, ex. "FR" — sert à la logique avion (jamais FR→FR). */
  country?: string;
}

export type LegKind = "rail" | "urban" | "intercity_bus" | "air" | "connection";

/**
 * Durée (min) à partir de laquelle un leg BUS est un AUTOCAR (bus longue
 * distance, ex. FlixBus) et non plus un transport en commun de courte
 * distance : 2 h de trajet.
 */
export const LONG_BUS_MIN_MIN = 120;

/** true si le leg est un bus longue distance (mode BUS et durée ≥ LONG_BUS_MIN_MIN). */
export function isLongDistanceBus(mode: string | undefined, durationMin: number): boolean {
  return (mode ?? "").toUpperCase() === "BUS" && durationMin >= LONG_BUS_MIN_MIN;
}

export interface RouterLeg {
  mode: string; // mode MOTIS brut (HIGHSPEED_RAIL, SUBWAY, WALK…)
  kind: LegKind;
  modeDetail: string; // TGV, Transilien, Métro…
  lineOrCarrier: string; // « TGV INOUI », « Transilien N »…
  from: string;
  to: string;
  fromCoord: [number, number];
  toCoord: [number, number];
  durationMin: number;
  startTime: string; // ISO 8601 Z
  endTime: string;
  intermediateStops: string[];
  /**
   * Géométrie réelle du leg (points [lat, lng]) quand le routeur la fournit
   * (MOTIS legGeometry) — sert au tracé de fin de partie sur les vraies voies.
   */
  geometry?: Array<[number, number]>;
  /** Leg estimé (navette aéroport) et non rejoué tel quel contre le GTFS. */
  estimated?: boolean;
}

export interface RouterItinerary {
  durationMin: number;
  transfers: number;
  startTime: string;
  endTime: string;
  legs: RouterLeg[];
}

export interface Router {
  readonly name: string;
  plan(
    from: TransitEndpoint,
    to: TransitEndpoint,
    timeIso: string,
    numItineraries?: number,
    /** Timeout de CET appel (ms) — permet de borner une génération par un délai global. */
    timeoutMs?: number,
  ): Promise<RouterItinerary[]>;
}

/* ---------- Helpers de format ---------- */

/** Offset de Europe/Paris (minutes) à un instant donné. */
export function parisOffsetMinutes(at: Date): number {
  const s = new Intl.DateTimeFormat("en-US", {
    timeZone: "Europe/Paris",
    hour12: false,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).format(at);
  const nums = s.match(/\d+/g);
  if (!nums || nums.length < 6) return 60;
  const [mo, dy, yr, hh, mm, ss] = nums.map(Number);
  const asUtc = Date.UTC(yr!, mo! - 1, dy!, hh! % 24, mm!, ss!);
  return Math.round((asUtc - at.getTime()) / 60000);
}

/**
 * Instant « AAAA-MM-JJ à HH:MM à Paris » au format ISO 8601 UTC attendu par
 * MOTIS (ex. parisTimeIso("2026-11-23", "08:00") = "2026-11-23T07:00:00Z").
 */
export function parisTimeIso(dateKey: string, hhmm = "08:00"): string {
  const [y, m, d] = dateKey.split("-").map(Number);
  const [hh, mm] = hhmm.split(":").map(Number);
  const naiveUtc = Date.UTC(y!, m! - 1, d!, hh!, mm!);
  const offset = parisOffsetMinutes(new Date(naiveUtc));
  return new Date(naiveUtc - offset * 60000).toISOString().replace(/\.\d{3}Z$/, "Z");
}

/* ---------- Normalisation MOTIS ---------- */

interface MotisStop {
  name?: string;
  lat?: number;
  lon?: number;
  departure?: string;
  arrival?: string;
}
interface MotisLeg {
  mode?: string;
  from?: MotisStop;
  to?: MotisStop;
  duration?: number;
  startTime?: string;
  endTime?: string;
  routeShortName?: string;
  routeLongName?: string;
  agencyName?: string;
  tripShortName?: string;
  displayName?: string;
  intermediateStops?: Array<Partial<MotisStop>>;
  /** Géométrie encodée (polyline Google, précision 1e-5) renvoyée par MOTIS. */
  legGeometry?: { points?: string; length?: number };
}
interface MotisItinerary {
  duration?: number;
  transfers?: number;
  startTime?: string;
  endTime?: string;
  legs?: MotisLeg[];
}
interface MotisResponse {
  itineraries?: MotisItinerary[];
}

/** Mode MOTIS → kind du journey. */
export function kindOfMotisMode(mode: string | undefined): LegKind {
  const m = (mode ?? "").toUpperCase();
  if (m.includes("RAIL")) return "rail"; // HIGHSPEED_RAIL, REGIONAL_RAIL, RAIL
  if (m === "WALK") return "connection";
  return "urban"; // SUBWAY, TRAM, BUS, FERRY
}

/**
 * Kind du leg connaissant son modeDetail : un RER (REGIONAL_RAIL en ligne
 * A–E) est un TRANSPORT EN COMMUN (urbain), pas un « train » — l'indice A le
 * compte dans « Transports en commun ». Un TER reste un train (rail).
 */
export function kindOfMotisLeg(mode: string | undefined, modeDetail: string): LegKind {
  const kind = kindOfMotisMode(mode);
  if (kind === "rail" && /^RER/i.test(modeDetail)) return "urban";
  return kind;
}

/**
 * Kind final du leg, durée comprise : un BUS de LONG_BUS_MIN_MIN (2 h) ou plus
 * est un AUTOCAR (bus longue distance) — catégorie à part, distincte des
 * transports en commun urbains (kind « intercity_bus »).
 */
export function kindOfLeg(mode: string | undefined, modeDetail: string, durationMin: number): LegKind {
  const kind = kindOfMotisLeg(mode, modeDetail);
  if (kind === "urban" && isLongDistanceBus(mode, durationMin)) return "intercity_bus";
  return kind;
}

/** Lettres de lignes RER (les Transilien utilisent H, J, L, N, P, R, U…). */
const RER_LETTERS = new Set(["A", "B", "C", "D", "E"]);

/**
 * Libellé humain du mode (indice A/B). Un REGIONAL_RAIL en ligne A–E est un
 * RER (ex. « B » à Paris = RER B, pas un « TER B ») ; en Transilien c'est une
 * ligne Transilien (« N ») ; sinon c'est un TER.
 */
export function modeDetailOf(mode: string | undefined, agency: string, shortName = ""): string {
  const m = (mode ?? "").toUpperCase();
  if (m === "HIGHSPEED_RAIL") return "TGV";
  if (m === "REGIONAL_RAIL") {
    // Réseaux urbains ferrés par marque (évite « TER » pour le DLR londonien).
    if (/DLR/i.test(agency)) return "DLR";
    if (/overground/i.test(agency)) return "Overground";
    if (/elizabeth/i.test(agency)) return "Elizabeth line";
    if (RER_LETTERS.has(shortName.toUpperCase())) return "RER";
    return /transilien/i.test(agency) ? "Transilien" : "TER";
  }
  if (m === "SUBWAY") return "Métro";
  if (m === "TRAM") return "Tram";
  if (m === "BUS") return "Bus";
  if (m === "FERRY") return "Ferry";
  if (m === "WALK") return "Marche à pied";
  return m || "Transport";
}

/**
 * « TGV INOUI 8604 » → « TGV INOUI » ; « N » + Transilien → « Transilien N » ;
 * « B » → « RER B » ; « EST 9050 » → « Eurostar » ; « IC 12 » → « Intercités » ;
 * métro « 14 » → « métro 14 » (via normalizeLineLabel).
 */
export function lineOf(
  leg: MotisLeg,
  kind: LegKind = kindOfMotisMode(leg.mode),
  modeDetail?: string,
): string {
  const short = (leg.routeShortName ?? "").replace(/\s+\d+$/, "").trim();
  const long = (leg.routeLongName ?? "").trim();
  const agency = leg.agencyName ?? "";
  const detail = modeDetail ?? modeDetailOf(leg.mode, agency, short);
  let base = short || long || leg.displayName || leg.tripShortName || "";
  // Un bus de substitution rail a parfois le routeShortName « TER 421708 » :
  // dans ce cas ce n'est PAS une ligne de train, on garde le nom long / « Navette ».
  if (kind === "urban" && /^TER\s*\d*$/i.test(base)) {
    base = long && !/^TER\s*\d*$/i.test(long) ? long : leg.displayName && !/^TER\s*\d*$/i.test(leg.displayName) ? leg.displayName : "Navette";
  }
  if (/transilien/i.test(agency) && /^[A-Z]$/i.test(base)) return "Transilien " + base.toUpperCase();
  if (detail === "RER" && RER_LETTERS.has(base.toUpperCase()) && base.length === 1) {
    return "RER " + base.toUpperCase();
  }
  // EST → Eurostar, IC → Intercités, métro « 14 » → « métro 14 ».
  return normalizeLineLabel(base, detail);
}

function coordOf(stop: MotisStop | undefined): [number, number] {
  return [Number(stop?.lat ?? 0), Number(stop?.lon ?? 0)];
}

/** Normalise un itinéraire MOTIS en RouterItinerary (arrêts intermédiaires inclus). */
export function normalizeItinerary(it: MotisItinerary): RouterItinerary {
  const legs: RouterLeg[] = [];
  for (const leg of it.legs ?? []) {
    const mode = leg.mode ?? "WALK";
    const agency = leg.agencyName ?? "";
    const shortName = (leg.routeShortName ?? "").trim();
    const durationMin = Math.max(0, Math.round((leg.duration ?? 0) / 60));
    let detail = kindOfMotisMode(mode) === "connection" ? "Correspondance" : modeDetailOf(mode, agency, shortName);
    // RER = transport en commun (urban), pas « train » ; TER reste rail.
    // BUS de 2 h ou plus = autocar (bus longue distance), catégorie à part.
    const kind = kindOfLeg(mode, detail, durationMin);
    if (kind === "intercity_bus") detail = "Autocar";
    const stops = (leg.intermediateStops ?? [])
      .map((s) => s.name)
      .filter((n): n is string => typeof n === "string" && n.length > 0);
    const fromName = leg.from?.name ?? "";
    const toName = leg.to?.name ?? "";
    // Les extrémités ne comptent pas comme arrêts intermédiaires.
    const inner = stops.filter((n) => n !== fromName && n !== toName);
    // Géométrie réelle du leg (polyline MOTIS) pour le tracé de fin de partie.
    // Assainie : une polyline malformée ne doit pas produire de coordonnées
    // hors bornes (crash MapLibre « Invalid LngLat » côté client).
    const decoded = leg.legGeometry?.points ? decodePolyline(leg.legGeometry.points) : undefined;
    const geom = decoded ? sanitizeLatLngs(decoded) : undefined;
    legs.push({
      mode,
      kind,
      modeDetail: detail,
      lineOrCarrier: kind === "connection" ? "" : lineOf(leg, kind, detail),
      from: fromName,
      to: toName,
      fromCoord: coordOf(leg.from),
      toCoord: coordOf(leg.to),
      durationMin,
      startTime: leg.startTime ?? leg.from?.departure ?? "",
      endTime: leg.endTime ?? leg.to?.arrival ?? "",
      intermediateStops: inner,
      geometry: geom && geom.length >= 2 ? geom : undefined, // sanitizeLatLngs garantit ≥ 2 points valides
    });
  }
  return {
    durationMin: Math.round((it.duration ?? 0) / 60),
    transfers: it.transfers ?? 0,
    startTime: it.startTime ?? "",
    endTime: it.endTime ?? "",
    legs,
  };
}

/* ---------- Sélection « optimal » ---------- */

/** Score = durée + pénalité par correspondance. */
export function itineraryScore(it: RouterItinerary): number {
  return it.durationMin + TRANSFER_PENALTY_MIN * it.transfers;
}

/**
 * Choisit l'itinéraire « optimal » parmi les réalistes :
 *   1. le moins de correspondances d'abord (un trajet direct ou à une seule
 *      correspondance est préféré — ex. Rennes → Mantes-la-Jolie : TGV +
 *      Transilien N plutôt que TGV + métro + TER, pourtant un peu plus lent) ;
 *   2. à nombre de correspondances égal, le plus rapide (durée, puis arrivée) ;
 *   3. garde-fou : si l'itinéraire à correspondances minimales est plus de
 *      2× plus lent que le plus rapide absolu, on prend le plus rapide.
 */
export function selectItinerary(itineraries: RouterItinerary[]): RouterItinerary | null {
  if (itineraries.length === 0) return null;
  const byDuration = [...itineraries].sort(
    (a, b) => a.durationMin - b.durationMin || (a.endTime || "Z").localeCompare(b.endTime || "Z"),
  );
  const fastest = byDuration[0]!;
  const minTransfers = Math.min(...itineraries.map((it) => it.transfers));
  const fewest = byDuration.filter((it) => it.transfers === minTransfers)[0]!;
  if (fewest.durationMin <= 2 * fastest.durationMin) return fewest;
  return fastest;
}

/* ---------- Conversion en journey (§4) ---------- */

/**
 * Convertit un RouterItinerary en segments de journey. Les gares de
 * correspondance (extrémité de chaque leg de transport) sont ajoutées comme
 * arrêts intermédiaires de leur segment : ce sont de vraies étapes du trajet
 * (source de l'indice D).
 *
 * Les pseudo-lieux START/END (legs à pied d'accès/arrivée) sont rebaptisés
 * AVEC LE CONTEXTE : START → origine du leg suivant, END → destination du leg
 * précédent (correct même quand deux itinéraires sont concaténés, ex.
 * accès aéroport + vol + arrivée aéroport).
 */
export function itineraryToSegments(it: RouterItinerary): JourneySegment[] {
  const transitIndices = it.legs.map((l, i) => (l.kind === "connection" ? -1 : i)).filter((i) => i >= 0);
  const lastTransit = transitIndices[transitIndices.length - 1] ?? -1;
  return it.legs.map((leg, i) => {
    let from = leg.from;
    let to = leg.to;
    if (from === "START") {
      const next = it.legs[i + 1];
      from = next && next.from !== "START" ? next.from : leg.to;
    }
    if (to === "END") {
      const prev = it.legs[i - 1];
      to = prev && prev.to !== "END" ? prev.to : leg.from;
    }
    const stops = [...leg.intermediateStops];
    // La gare d'arrivée d'un leg de transport (sauf le dernier) est une étape
    // réelle — sauf pour l'avion : l'aéroport d'arrivée est la destination.
    if (
      leg.kind !== "connection" &&
      leg.kind !== "air" &&
      !leg.estimated &&
      i !== lastTransit &&
      to &&
      !stops.includes(to)
    ) {
      stops.push(to);
    }
    const segment: JourneySegment = {
      index: i + 1,
      kind: leg.kind,
      modeDetail: leg.modeDetail,
      lineOrCarrier: leg.lineOrCarrier,
      durationMin: leg.durationMin,
      from,
      to,
      fromCoord: leg.fromCoord,
      toCoord: leg.toCoord,
    };
    // Horaires réels du leg : la vérification rejoue chaque segment à SON
    // horaire (et non à 08:00), pour valider le bon train/ligne (§M2).
    if (leg.startTime) segment.startTime = leg.startTime;
    if (leg.endTime) segment.endTime = leg.endTime;
    if (leg.estimated) segment.estimated = true;
    if (stops.length > 0) segment.intermediateStops = stops;
    // Géométrie réelle du leg (voies ferrées pour un train, routes pour un
    // bus/autocar) : le tracé de fin de partie suit ainsi les vraies
    // infrastructures sans re-jeu (repli Overpass/routeur sinon).
    if (leg.geometry && leg.geometry.length >= 2) segment.geometry = leg.geometry;
    return segment;
  });
}

/* ---------- Client ---------- */

export class TransitousRouter implements Router {
  readonly name = "transitous";
  // Géocodage mémoïsé (par process) : les données géocodées sont STATIQUES,
  // et la génération réutilise souvent les mêmes noms (aéroports des accès
  // avion, villes des paires réessayées) — chaque appel économisé est un
  // aller-retour HTTP de moins sur le chemin critique de la génération.
  // On cache la PROMESSE pour dédupliquer aussi les appels concurrents.
  private readonly geocodeAllCache = new Map<string, Promise<Array<TransitEndpoint & { type?: string }>>>();
  private readonly geocodeCache = new Map<string, Promise<TransitEndpoint | null>>();
  constructor(
    private readonly baseUrl: string = TRANSITOUS_BASE_URL,
    private readonly defaultTimeoutMs?: number,
  ) {}

  async plan(
    from: TransitEndpoint,
    to: TransitEndpoint,
    timeIso: string,
    numItineraries = 8,
    timeoutMs?: number,
  ): Promise<RouterItinerary[]> {
    const params = new URLSearchParams({
      fromPlace: from.lat + "," + from.lng,
      toPlace: to.lat + "," + to.lng,
      time: timeIso,
      numItineraries: String(numItineraries),
      passengers: "0", // vélos non pris en compte
    });
    const controller = new AbortController();
    // Timeout UNIQUEMENT si demandé explicitement : pas de limite par défaut.
    const timeout = timeoutMs ?? this.defaultTimeoutMs;
    const timer = timeout != null ? setTimeout(() => controller.abort(), timeout) : null;
    try {
      const res = await fetch(this.baseUrl + "/api/v1/plan?" + params.toString(), {
        headers: { Accept: "application/json", "User-Agent": BROWSER_UA },
        signal: controller.signal,
      });
      if (!res.ok) {
        // Pas de silence : un 5xx/429 du routeur explique à lui seul une
        // génération qui échoue sur TOUTES les paires (→ 503 côté jeu).
        console.error(
          "transitous plan HTTP " + res.status + " (" + from.name + " → " + to.name + " à " + timeIso + ")",
        );
        return [];
      }
      const json = (await res.json()) as MotisResponse;
      return (json.itineraries ?? []).map(normalizeItinerary);
    } catch (err) {
      // « This operation was aborted » = NOTRE AbortController a annulé le
      // fetch après un timeout EXPLICITE (deadline de génération) : l'API n'a
      // pas répondu à temps pour cet appel.
      if (controller.signal.aborted) {
        console.error(
          "transitous plan : timeout après " + timeout + " ms, requête abandonnée (" +
            from.name + " → " + to.name + ") — API lente ou injoignable",
        );
      } else {
        // Réseau injoignable (DNS, TLS…) : on logue pour diagnostiquer les
        // 503 « dès la première tentative » (toutes les paires échouent).
        console.error(
          "transitous plan a échoué (" + from.name + " → " + to.name + ") :",
          (err as Error).message,
        );
      }
      return [];
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * Géocodage (CLI check:itinerary).
   * @param preferStop true → préfère un arrêt STOP (gare) à une PLACE (ville) :
   *                   on planifie gare → gare quand la ville a une gare.
   */
  async geocode(text: string, preferStop = false): Promise<TransitEndpoint | null> {
    const key = (preferStop ? "1:" : "0:") + text;
    let cached = this.geocodeCache.get(key);
    if (!cached) {
      cached = (async () => {
        const hits = await this.geocodeAll(text);
        if (hits.length === 0) return null;
        const place = preferStop
          ? (hits.find((p) => p.type === "STOP") ?? hits.find((p) => p.type === "PLACE") ?? hits[0])
          : (hits.find((p) => p.type === "PLACE") ?? hits.find((p) => p.type === "STOP") ?? hits[0]);
        return { name: place!.name, lat: place!.lat, lng: place!.lng };
      })();
      this.geocodeCache.set(key, cached);
      // Pas de cache négatif : un échec transitoire (réseau) ne doit pas être
      // mémorisé à vie — on le retire pour retenter au prochain appel.
      void cached.then((hit) => {
        if (hit === null) this.geocodeCache.delete(key);
      });
    }
    return cached;
  }

  /** Tous les candidats géocodés (avec leur type STOP/PLACE) — mémoïsé (succès seulement). */
  geocodeAll(text: string): Promise<Array<TransitEndpoint & { type?: string }>> {
    let cached = this.geocodeAllCache.get(text);
    if (!cached) {
      cached = (async () => {
        const params = new URLSearchParams({ text, count: "10" });
        try {
          const res = await fetch(this.baseUrl + "/api/v1/geocode?" + params.toString(), {
            headers: { Accept: "application/json", "User-Agent": BROWSER_UA },
          });
          if (!res.ok) {
            console.error("transitous geocode HTTP " + res.status + " (" + text + ")");
            return [];
          }
          const json = (await res.json()) as Array<{ name?: string; lat?: number; lon?: number; type?: string }>;
          return json
            .filter((p) => typeof p.lat === "number" && typeof p.lon === "number")
            .map((p) => ({ name: p.name ?? text, lat: p.lat as number, lng: p.lon as number, type: p.type }));
        } catch (err) {
          console.error("transitous geocode a échoué (" + text + ") :", (err as Error).message);
          return [];
        }
      })();
      this.geocodeAllCache.set(text, cached);
      // Pas de cache négatif sur échec transitoire.
      void cached.then((hits) => {
        if (hits.length === 0) this.geocodeAllCache.delete(text);
      });
    }
    return cached;
  }
}

/**
 * Résout le point de planification d'une ville : sa gare (STOP) si elle en a
 * une et que preferStation, sinon la ville (PLACE), sinon ses coordonnées.
 *
 * Désambiguïsation : quand la ville a des coordonnées connues (base de
 * données), on choisit le candidat géocodé LE PLUS PROCHE de ces coordonnées
 * — sinon « Vienna » pouvait renvoyer Vienna (Virginia, USA) !
 */
export async function resolveEndpoint(
  router: Router & {
    geocode?: (text: string, preferStop?: boolean) => Promise<TransitEndpoint | null>;
    geocodeAll?: (text: string) => Promise<Array<TransitEndpoint & { type?: string }>>;
  },
  city: TransitEndpoint,
  preferStation: boolean,
): Promise<TransitEndpoint> {
  const hasRef = Number.isFinite(city.lat) && Number.isFinite(city.lng) && (city.lat !== 0 || city.lng !== 0);
  if (router.geocodeAll && hasRef) {
    const hits = await router.geocodeAll(city.name);
    if (hits.length > 0) {
      const sorted = hits
        .map((h) => ({ h, d: haversineKm(city.lat, city.lng, h.lat, h.lng) }))
        .sort((a, b) => a.d - b.d);
      const best = sorted[0]!;
      // Gare (STOP) proche du meilleur candidat si demandé.
      if (preferStation) {
        const stopNear = sorted.find((x) => x.h.type === "STOP" && x.d <= Math.max(best.d, 15));
        if (stopNear) {
          return { name: stopNear.h.name, lat: stopNear.h.lat, lng: stopNear.h.lng, country: city.country };
        }
      }
      return { name: best.h.name, lat: best.h.lat, lng: best.h.lng, country: city.country };
    }
  }
  if (router.geocode) {
    const found = await router.geocode(city.name, preferStation);
    if (found) return { ...found, country: city.country };
  }
  return city;
}
