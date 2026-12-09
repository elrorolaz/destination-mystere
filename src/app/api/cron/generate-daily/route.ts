// POST /api/cron/generate-daily — génère les TROIS itinéraires du jour (M2+,
// spécification §6).
//
//   - protégé par CRON_SECRET : « Authorization: Bearer <CRON_SECRET> » ;
//   - génère AUJOURD'HUI (Europe/Paris) et DEMAIN (J+1 en avance, §6.5) ;
//   - idempotent : un itinéraire (date, n°) déjà présent est laissé tel quel
//     (relancer deux fois donne les mêmes duos de villes, §6.2) ;
//   - repli : si la génération d'un itinéraire échoue (API indisponible,
//     etc.), le fixture data/fixtures/demo-journey.json est chargé à sa place
//     (§6.5).
//
// Déclenchement : vercel.json (cron 05:00 Europe/Paris), GitHub Actions ou
// node-cron sur VPS. En local : npm run challenge:generate.

import { NextRequest, NextResponse } from "next/server";
import { challengeDateFromKey, parisDateKey } from "../../../../lib/paris-date.ts";
import {
  ensureRoutesForDate,
  getTodayRoutes,
} from "../../../../server/challenge-store.ts";

export const dynamic = "force-dynamic";

/** Clés de dates à générer : aujourd'hui + demain (J+1 en avance, §6.5). */
function defaultDateKeys(): string[] {
  const today = parisDateKey();
  const tomorrow = parisDateKey(new Date(Date.now() + 24 * 60 * 60 * 1000));
  return today === tomorrow ? [today] : [today, tomorrow];
}

export async function POST(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: "CRON_SECRET non configuré : cron refusé" },
      { status: 403 },
    );
  }
  const auth = req.headers.get("authorization") ?? "";
  if (auth !== "Bearer " + secret) {
    return NextResponse.json({ error: "Non autorisé" }, { status: 401 });
  }

  let dateKeys = defaultDateKeys();
  try {
    const body = (await req.json()) as { dates?: unknown };
    if (Array.isArray(body.dates)) {
      const valid = body.dates.filter(
        (d): d is string => typeof d === "string" && /^\d{4}-\d{2}-\d{2}$/.test(d),
      );
      if (valid.length > 0) dateKeys = valid;
    }
  } catch {
    // corps absent ou invalide : dates par défaut
  }

  const results = [];
  for (const dateKey of dateKeys) {
    const date = challengeDateFromKey(dateKey);
    // Les 3 itinéraires manquants d'une date sont générés EN PARALLÈLE
    // (ensureRoutesForDate) : le cron génère aujourd'hui + demain, et chaque
    // génération enchaîne plusieurs appels au routeur.
    const slotResults = await ensureRoutesForDate(date, dateKey);
    results.push({
      date: dateKey,
      routes: slotResults.map((r) =>
        r.route
          ? {
              route: r.slot,
              status: r.status,
              origin: r.route.originCity.name,
              destination: r.route.destinationCity.name,
              totalDurationMin: r.route.totalDurationMin,
            }
          : { route: r.slot, status: r.status, error: "génération et repli ont échoué" },
      ),
    });
  }
  return NextResponse.json({ ok: true, results });
}

/** GET de santé : indique si le cron est configuré (sans le révéler). */
export async function GET() {
  const configured = typeof process.env.CRON_SECRET === "string" && process.env.CRON_SECRET.length > 0;
  const routes = await getTodayRoutes().catch(() => []);
  return NextResponse.json({
    cronConfigured: configured,
    todayRoutes: routes.map((r) => ({
      date: parisDateKey(),
      routeIndex: r.routeIndex,
      origin: r.originCity.name,
      destination: r.destinationCity.name,
      totalDurationMin: r.totalDurationMin,
    })),
  });
}
