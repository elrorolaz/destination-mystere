// POST /api/match/next — passe à l'itinéraire suivant du match À LA DEMANDE
// actif (M6) : la manche courante doit être terminée. Renvoie le nouvel état
// public (mêmes formes que /api/route/next).

import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { GameError, nextAdHocRoute } from "../../../../server/game-service.ts";

export const dynamic = "force-dynamic";

const GUEST_COOKIE = "dm_guest";

export async function POST() {
  try {
    const store = await cookies();
    const guestKey = store.get(GUEST_COOKIE)?.value;
    if (!guestKey) {
      return NextResponse.json({ error: "Session introuvable" }, { status: 400 });
    }
    return NextResponse.json(await nextAdHocRoute(guestKey));
  } catch (err) {
    if (err instanceof GameError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("POST /api/match/next :", err);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}
