// GET /api/cities — couche « constellation » de la carte (M3+).
// La carte demande les villes visibles selon le zoom (minPopulation croissant
// quand on dézoome) ; les bornes sont clampées côté serveur et le volume
// plafonné. Aucune donnée de partie ici : uniquement le référentiel de villes.
//
// Difficulté échelonnée : PENDANT UNE MANCHE, seules les villes « possibles »
// (population ≥ seuil de la destination de l'itinéraire courant, lu depuis la
// session invité — jamais depuis un paramètre client) sont servies : les autres
// ne sont NI affichées NI cliquables. Le seuil du zoom s'applique en plus
// (max des deux).
//
// Design : UNE SEULE entrée par agglomération affichée. Chaque ville est
// rattachée à la ville la plus peuplée dans un rayon de 15 km (cluster,
// src/lib/geo/clusters.ts) : seules les villes de référence passent le filtre
// isRef — les communes périphériques (et les arrondissements, renommés du nom
// de leur parent à l'import) ne sont pas servies. dedupeCitiesByName reste en
// filet de sécurité. Le snap serveur aboutit lui aussi sur la référence.

import { cookies } from "next/headers";
import { NextRequest, NextResponse } from "next/server";
import { db } from "../../../lib/db.ts";
import { dedupeCitiesByName } from "../../../lib/cities-dedupe.ts";
import { getCitiesCache } from "../../../server/cities.ts";
import { currentDestCountry, currentRouteFloor } from "../../../server/game-service.ts";
import type { CityMapPoint } from "../../../lib/game-types.ts";

export const dynamic = "force-dynamic";

const MAX_CITIES = 6000;
const GUEST_COOKIE = "dm_guest";

function clampParam(params: URLSearchParams, key: string, min: number, max: number, dflt: number): number {
  const raw = Number(params.get(key));
  if (!Number.isFinite(raw)) return dflt;
  return Math.min(max, Math.max(min, raw));
}

export async function GET(req: NextRequest) {
  const params = req.nextUrl.searchParams;
  const minLat = clampParam(params, "minLat", -90, 90, 35);
  const maxLat = clampParam(params, "maxLat", -90, 90, 72);
  const minLng = clampParam(params, "minLng", -180, 180, -12);
  const maxLng = clampParam(params, "maxLng", -180, 180, 42);
  const zoomMinPopulation = clampParam(params, "minPopulation", 0, 20_000_000, 80_000);
  // Seuil de difficulté de la manche courante (serveur, depuis la session) :
  // seules les villes possibles sont affichées. M6 : quand un match à la
  // demande au périmètre restreint est actif (ex. France), seules les villes
  // de ce pays sont servies — les villes inéligibles ne sont PAS affichées.
  const store = await cookies();
  const guestKey = store.get(GUEST_COOKIE)?.value;
  const floor = await currentRouteFloor(guestKey);
  const destCountry = await currentDestCountry(guestKey);
  const minPopulation = Math.max(zoomMinPopulation, floor);

  const cache = await getCitiesCache();
  if (!cache) {
    return NextResponse.json({ cities: [] });
  }

  const rows = await db.city.findMany({
    where: {
      lat: { gte: minLat, lte: maxLat },
      lng: { gte: minLng, lte: maxLng },
      population: { gte: minPopulation },
      ...(destCountry ? { country: destCountry } : {}),
    },
    select: {
      id: true,
      name: true,
      country: true,
      lat: true,
      lng: true,
      population: true,
      hasTrainStation: true,
    },
    orderBy: { population: "desc" },
    take: MAX_CITIES,
  });

  // Une seule entrée par agglomération : la ville de référence du cluster.
  const cities: CityMapPoint[] = dedupeCitiesByName(rows).filter((r) =>
    cache.clusters.isRef(r.id),
  );
  return NextResponse.json({ cities });
}
