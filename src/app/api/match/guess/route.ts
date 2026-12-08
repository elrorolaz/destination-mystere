// POST /api/match/guess — proposition (lat/lng du clic) sur le match À LA
// DEMANDE actif (M6). Même logique serveur que /api/guess (snap, vérification,
// score, indices), via submitAdHocGuess. Le client n'envoie QUE lat/lng (§7).

import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { GameError, submitAdHocGuess } from "../../../../server/game-service.ts";

export const dynamic = "force-dynamic";

const GUEST_COOKIE = "dm_guest";

export async function POST(req: Request) {
  try {
    const store = await cookies();
    const guestKey = store.get(GUEST_COOKIE)?.value;
    if (!guestKey) {
      return NextResponse.json({ error: "Session introuvable" }, { status: 400 });
    }
    const body = (await req.json()) as { lat?: number; lng?: number };
    if (
      typeof body.lat !== "number" ||
      typeof body.lng !== "number" ||
      !Number.isFinite(body.lat) ||
      !Number.isFinite(body.lng)
    ) {
      return NextResponse.json({ error: "lat/lng requis" }, { status: 400 });
    }
    const state = await submitAdHocGuess(guestKey, body.lat, body.lng);
    return NextResponse.json(state);
  } catch (err) {
    if (err instanceof GameError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("POST /api/match/guess :", err);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}
