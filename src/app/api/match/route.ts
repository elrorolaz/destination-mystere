// Match À LA DEMANDE (M6, §1.5) :
//   POST /api/match — crée (ou reprend) le match de l'invité pour la config
//     { scope, difficulty, rounds } (venue de /a-la-demande via /jouer en query
//     string) ou { tutorial: true } (partie de démonstration sur le fixture).
//     body.fresh === true force un NOUVEAU match même si la config est identique.
//     Renvoie l'état public du match (mêmes formes que /api/challenge).
//   GET  /api/match — état public du match à la demande actif (recharger /jouer).
//
// Identité : cookie invité httpOnly « dm_guest » (créé ici si absent).
// Anti-triche §7 : la réponse ne contient jamais la destination ni le journey
// d'une manche avant sa fin (buildPublicState, testé).

import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { matchBodyToConfig } from "../../../lib/on-demand.ts";
import {
  createAdHocMatch,
  createTutorialMatch,
} from "../../../server/ad-hoc-match.ts";
import { GameError, getAdHocPublicState } from "../../../server/game-service.ts";

export const dynamic = "force-dynamic";

const GUEST_COOKIE = "dm_guest";
const SIX_MONTHS_S = 60 * 60 * 24 * 182;

async function guestKeyOf(): Promise<{ guestKey: string; cookieHeader: string | null }> {
  const store = await cookies();
  let guestKey = store.get(GUEST_COOKIE)?.value;
  let cookieHeader: string | null = null;
  if (!guestKey) {
    guestKey = crypto.randomUUID();
    cookieHeader =
      GUEST_COOKIE + "=" + guestKey + "; Path=/; HttpOnly; SameSite=Lax; Max-Age=" + SIX_MONTHS_S;
  }
  return { guestKey, cookieHeader };
}

function json(body: unknown, status = 200, cookieHeader: string | null = null) {
  const res = NextResponse.json(body, { status });
  if (cookieHeader) res.headers.append("Set-Cookie", cookieHeader);
  return res;
}

export async function POST(req: Request) {
  try {
    const { guestKey, cookieHeader } = await guestKeyOf();
    const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
    let state;
    if (body.tutorial === true) {
      state = await createTutorialMatch(guestKey);
    } else {
      // Body JSON du client : accepte showDistance (boolean) ET distance ("0"/"1").
      const config = matchBodyToConfig(body);
      state = await createAdHocMatch(guestKey, config, { fresh: body.fresh === true });
    }
    return json(state, 200, cookieHeader);
  } catch (err) {
    if (err instanceof GameError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("POST /api/match :", err);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}

export async function GET() {
  try {
    const store = await cookies();
    const guestKey = store.get(GUEST_COOKIE)?.value;
    if (!guestKey) {
      return NextResponse.json({ error: "Aucun match à la demande en cours" }, { status: 404 });
    }
    return NextResponse.json(await getAdHocPublicState(guestKey));
  } catch (err) {
    if (err instanceof GameError) {
      return NextResponse.json({ error: err.message }, { status: err.status });
    }
    console.error("GET /api/match :", err);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}
