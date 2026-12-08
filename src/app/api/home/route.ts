// GET /api/home — résumé du match du jour pour l'écran d'accueil : la page
// principale (/") y lit si la partie quotidienne a été commencée / terminée
// et le score obtenu, SANS créer de session ni générer d'itinéraires (la
// génération reste réservée à /api/challenge, quand on ouvre /jouer).
// Anti-triche §7 : statuts, scores et carrés uniquement — jamais de
// destination ni de journey.

import { cookies } from "next/headers";
import { NextResponse } from "next/server";
import { getHomeSummary } from "../../../server/home.ts";

export const dynamic = "force-dynamic";

const GUEST_COOKIE = "dm_guest";

export async function GET() {
  try {
    const store = await cookies();
    // Lecture seule : PAS de création de cookie invité ici.
    const guestKey = store.get(GUEST_COOKIE)?.value;
    const summary = await getHomeSummary(guestKey);
    return NextResponse.json(summary);
  } catch (err) {
    console.error("GET /api/home :", err);
    return NextResponse.json({ error: "Erreur serveur" }, { status: 500 });
  }
}
