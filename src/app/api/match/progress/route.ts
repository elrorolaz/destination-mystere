// GET /api/match/progress — progression de la GÉNÉRATION des itinéraires d'un
// match à la demande (UX écran de chargement) : phase courante (création de
// la route 1 ou remplissage arrière-plan des manches 2..N), étape en cours,
// pourcentage, estimation du temps restant (ETA basé sur les durées observées),
// et nombre d'itinéraires déjà prêts. Le client interroge cette route en
// polling (~1 s) pendant qu'il attend POST /api/match ou POST /api/match/next.

import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { buildProgressPayload } from "../../../../server/generation-progress.ts";

export const dynamic = "force-dynamic";

const GUEST_COOKIE = "dm_guest";

export async function GET() {
  try {
    const store = await cookies();
    const guestKey = store.get(GUEST_COOKIE)?.value;
    if (!guestKey) {
      return NextResponse.json(
        {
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
        },
        { status: 200 },
      );
    }
    return NextResponse.json(await buildProgressPayload(guestKey));
  } catch (err) {
    console.error("GET /api/match/progress :", err);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}
