// GET /api/route-geometry — tracés de fin de manche / de match (M3+).
//
//   - ?route=N (1..routeCount, défaut = manche courante du match) : tracé de
//     l'itinéraire N, autorisé seulement si la manche N est terminée (§7) ;
//   - ?all=1 : TOUS les itinéraires du match (avec routeIndex sur chaque
//     tracé, pour les distinguer sur la carte), autorisé seulement si le
//     match est terminé ;
//   - ?match=adhoc : match À LA DEMANDE actif (M6) au lieu du match du jour.
//
// Segments de transport : d'abord la géométrie RÉELLE du leg stockée avec le
// journey (legGeometry GTFS/MOTIS : voies ferrées pour un train, routes pour
// un bus/autocar) ; sinon l'infrastructure OpenStreetMap du profil du segment
// via infraPath (voies ferrées « rail », voies urbaines + routes « urban »,
// routes « road », séquentiel pour ménager l'API) ; sinon repli sur la
// géométrie réelle du leg rejoué auprès du routeur. Air : arc Bézier.
// Connection : ligne droite.

import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { db } from "../../../lib/db.ts";
import { haversineKm } from "../../../lib/geo/haversine.ts";
import { sanitizeLatLngs } from "../../../lib/geo/points.ts";
import { challengeDateFromKey, parisDateKey } from "../../../lib/paris-date.ts";
import { ROUTE_COUNT, type SegmentTrace } from "../../../lib/game-types.ts";
import { getRoute } from "../../../server/challenge-store.ts";
import {
  getActiveAdHocSession,
  type StoredAdHocRoute,
} from "../../../server/game-service.ts";
import { airArc, infraPath, smoothArc, type InfraProfile, type LatLon } from "../../../server/routing/rail-geometry.ts";
import { defaultRouter } from "../../../server/routing/router.ts";
import type { Journey } from "../../../server/routing/types.ts";

export const dynamic = "force-dynamic";

const GUEST_COOKIE = "dm_guest";

/* ---------- Repli routeur : géométrie réelle du leg via MOTIS ---------- */

// Quand Overpass (OpenStreetMap) est indisponible, on rejoue le segment auprès
// du routeur (Transitous/MOTIS) à SON horaire de départ : le leg renvoyé porte
// sa géométrie réelle (legGeometry, voies GTFS) — le tracé suit alors quand
// même les vraies voies, sans dépendre d'Overpass.

const routerGeomCache = new Map<string, { at: number; geometry: LatLon[] }>();
const ROUTER_GEOM_TTL_MS = 6 * 60 * 60 * 1000;

async function routerLegGeometry(
  from: LatLon,
  to: LatLon,
  timeIso?: string,
): Promise<LatLon[] | null> {
  const key = from[0].toFixed(4) + "," + from[1].toFixed(4) + ">" + to[0].toFixed(4) + "," + to[1].toFixed(4);
  const hit = routerGeomCache.get(key);
  if (hit && Date.now() - hit.at < ROUTER_GEOM_TTL_MS) return hit.geometry;

  try {
    const router = defaultRouter();
    const time = timeIso && timeIso.length >= 10 ? timeIso : new Date().toISOString();
    const itineraries = await router.plan(
      { name: "Départ", lat: from[0], lng: from[1] },
      { name: "Arrivée", lat: to[0], lng: to[1] },
      time,
      3,
    );
    let best: LatLon[] | null = null;
    for (const it of itineraries) {
      for (const leg of it.legs) {
        if (leg.kind === "connection" || !leg.geometry || leg.geometry.length < 2) continue;
        const g = leg.geometry;
        const first = g[0]!;
        const last = g[g.length - 1]!;
        const dStart = haversineKm(from[0], from[1], first[0], first[1]);
        const dEnd = haversineKm(to[0], to[1], last[0], last[1]);
        // Le leg doit couvrir le segment demandé (extrémités à < 15 km).
        if (dStart < 15 && dEnd < 15) {
          if (!best || g.length > best.length) best = g;
        }
      }
    }
    if (best) {
      routerGeomCache.set(key, { at: Date.now(), geometry: best });
      return best;
    }
  } catch {
    // routeur indisponible : repli ligne droite
  }
  return null;
}

/** Cache des tracés par itinéraire (date#route) : un itinéraire du jour ne
 *  change pas — on ne recalcule jamais ses tracés (résultat final instantané). */
const traceCache = new Map<string, { at: number; traces: SegmentTrace[] }>();
const TRACE_CACHE_TTL_MS = 12 * 60 * 60 * 1000;

/**
 * Géométrie stockée d'un segment utilisable telle quelle : points valides ET
 * extrémités proches des coordonnées du segment (sinon la géométrie stockée
 * ne correspond pas au tronçon — ex. leg d'un autre itinéraire — et on
 * retombe sur Overpass/routeur).
 */
const STORED_GEOM_MAX_ENDPOINT_KM = 100;

function usableStoredGeometry(segment: Journey["segments"][number], from: LatLon, to: LatLon): LatLon[] | null {
  if (!segment.geometry || segment.geometry.length < 2) return null;
  const clean = sanitizeLatLngs(segment.geometry);
  if (clean.length < 2) return null;
  const first = clean[0]!;
  const last = clean[clean.length - 1]!;
  const dStart = haversineKm(from[0], from[1], first[0], first[1]);
  const dEnd = haversineKm(to[0], to[1], last[0], last[1]);
  if (dStart > STORED_GEOM_MAX_ENDPOINT_KM && dEnd > STORED_GEOM_MAX_ENDPOINT_KM) return null;
  return clean;
}

/** Tracés d'un journey (boucle séquentielle volontaire : un Overpass à la fois). */
async function tracesForJourney(journey: Journey, routeIndex?: number): Promise<SegmentTrace[]> {
  const traces: SegmentTrace[] = [];
  for (const segment of journey.segments) {
    const from = segment.fromCoord;
    const to = segment.toCoord;
    if (!from || !to) continue;
    let geometry: LatLon[];
    let followsTracks = false;
    // 0) Géométrie RÉELLE du leg stockée avec le journey (legGeometry
    //    GTFS/MOTIS) : le train suit les voies ferrées, le bus/l'autocar
    //    et l'urbain suivent les routes — sans aucun appel externe.
    const stored = segment.kind !== "air" && segment.kind !== "connection"
      ? usableStoredGeometry(segment, from, to)
      : null;
    if (segment.kind === "air") {
      geometry = airArc(from, to);
      followsTracks = true;
    } else if (segment.kind === "connection") {
      geometry = [from, to];
    } else if (stored) {
      geometry = stored;
      followsTracks = true;
    } else {
      // Profil d'infrastructure du tronçon : voies ferrées pour un train,
      // routes pour un autocar, voies urbaines + routes pour l'urbain.
      const profile: InfraProfile =
        segment.kind === "intercity_bus" ? "road" : segment.kind === "rail" ? "rail" : "urban";
      // 1) Infrastructure OpenStreetMap (Overpass) du profil si joignable…
      const result = await infraPath(from, to, profile);
      if (result.followsTracks) {
        geometry = result.geometry;
        followsTracks = true;
      } else {
        // 2) …sinon géométrie réelle du leg rejoué auprès du routeur (MOTIS),
        //    qui suit les mêmes voies/routes (GTFS) sans dépendre d'Overpass.
        const alt = await routerLegGeometry(from, to, segment.startTime);
        if (alt) {
          geometry = alt;
          followsTracks = true;
        } else {
          // Repli final : au lieu d'une ligne droite anguleuse, une courbe de
          // Bézier douce (bombée vers le nord) — le tracé reste lisse.
          geometry = smoothArc(from, to, 32, 0.06);
          followsTracks = false;
        }
      }
    }
    // Assainissement final : aucun point invalide ne part au client (un NaN
    // ou une latitude hors bornes ferait planter MapLibre au cadrage).
    const clean = sanitizeLatLngs(geometry);
    if (clean.length < 2) continue; // géométrie inutilisable : segment non tracé
    traces.push({
      index: segment.index,
      kind: segment.kind,
      routeIndex,
      followsTracks,
      geometry: clean,
    });
  }
  return traces;
}

export async function GET(req: NextRequest) {
  const store = await cookies();
  const guestKey = store.get(GUEST_COOKIE)?.value;
  if (!guestKey) {
    return NextResponse.json(
      { error: "Session introuvable, rechargez la page" },
      { status: 400 },
    );
  }

  const params = req.nextUrl.searchParams;
  const adhoc = params.get("match") === "adhoc";

  // Source du match : à la demande actif (M6) ou match du jour.
  let session: { id: string; currentRouteIndex: number };
  let routeCount: number;
  let cachePrefix: string;
  let journeyAt: (slot: number) => Promise<Journey | null>;
  if (adhoc) {
    const s = await getActiveAdHocSession(guestKey);
    if (!s || !s.adHocMatch) {
      return NextResponse.json(
        { error: "Aucun match à la demande en cours" },
        { status: 404 },
      );
    }
    session = s;
    routeCount = s.adHocMatch.rounds;
    cachePrefix = "adhoc:" + s.adHocMatch.id;
    const stored = s.adHocMatch.routes as unknown as StoredAdHocRoute[];
    journeyAt = async (slot) => stored.find((r) => r.routeIndex === slot)?.journey ?? null;
  } else {
    const date = challengeDateFromKey(parisDateKey());
    const s = await db.gameSession.findUnique({
      where: { guestKey_challengeDate: { guestKey, challengeDate: date } },
    });
    if (!s) {
      return NextResponse.json({ error: "Aucune partie en cours" }, { status: 404 });
    }
    session = s;
    routeCount = ROUTE_COUNT;
    cachePrefix = parisDateKey();
    journeyAt = async (slot) => {
      const route = await getRoute(date, slot);
      return route ? (route.journey as unknown as Journey) : null;
    };
  }

  const routeSessions = await db.routeSession.findMany({
    where: { sessionId: session.id },
    select: { routeIndex: true, status: true },
  });
  const statusOf = (slot: number): string | null =>
    routeSessions.find((r) => r.routeIndex === slot)?.status ?? null;

  const wantAll = params.get("all") === "1";
  const routeParam = Number(params.get("route") ?? session.currentRouteIndex);
  const routeIndex =
    Number.isInteger(routeParam) && routeParam >= 1 && routeParam <= routeCount
      ? routeParam
      : session.currentRouteIndex;
  const slots = Array.from({ length: routeCount }, (_, i) => i + 1);

  if (wantAll) {
    // Tous les itinéraires ne sont tracés qu'une fois le match terminé (§7).
    const allDone = slots.every((slot) => {
      const st = statusOf(slot);
      return st !== null && st !== "ACTIVE";
    });
    if (!allDone) {
      return NextResponse.json(
        { error: "Les itinéraires ne sont révélés qu'à la fin du match" },
        { status: 403 },
      );
    }
    // Calcul des itinéraires EN PARALLÈLE (cache par itinéraire : un second
    // appel, ex. après recharge, est instantané).
    const perRoute = await Promise.all(
      slots.map(async (slot) => {
        const cacheKey = cachePrefix + "#" + slot;
        const hit = traceCache.get(cacheKey);
        if (hit && Date.now() - hit.at < TRACE_CACHE_TTL_MS) return hit.traces;
        const journey = await journeyAt(slot);
        if (!journey) return [] as SegmentTrace[];
        const traces = await tracesForJourney(journey, slot);
        traceCache.set(cacheKey, { at: Date.now(), traces });
        return traces;
      }),
    );
    return NextResponse.json({ traces: perRoute.flat() });
  }

  // Tracé d'une seule manche : autorisée seulement si elle est terminée.
  const status = statusOf(routeIndex);
  if (status === null || status === "ACTIVE") {
    return NextResponse.json(
      { error: "Le tracé n'est révélé qu'à la fin de l'itinéraire" },
      { status: 403 },
    );
  }
  const cacheKey = cachePrefix + "#" + routeIndex;
  const hit = traceCache.get(cacheKey);
  if (hit && Date.now() - hit.at < TRACE_CACHE_TTL_MS) {
    return NextResponse.json({ traces: hit.traces });
  }
  const journey = await journeyAt(routeIndex);
  if (!journey) {
    return NextResponse.json({ error: "Aucun itinéraire pour ce numéro" }, { status: 503 });
  }
  const traces = await tracesForJourney(journey, routeIndex);
  traceCache.set(cacheKey, { at: Date.now(), traces });
  return NextResponse.json({ traces });
}
