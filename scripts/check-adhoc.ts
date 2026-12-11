// Vérification de bout en bout d'un match À LA DEMANDE (M6, sans serveur HTTP) :
// création du match en base (2 manches sur le fixture, showDistance=false),
// état public, proposition (distance masquée), passage à l'itinéraire SUIVANT
// (nextAdHocRoute — régression « impossible de passer au suivant »), fin du
// match. Le périmètre europe est utilisé ici (le fixture va en Autriche) ;
// le filtre de pays france est couvert par tests/scope-filters.test.ts.
//
//   npx tsx scripts/check-adhoc.ts
//
// Crée une session de test (guestKey jetable) dans la base de dev.

import { Prisma } from "@prisma/client";
import { db } from "../src/lib/db.ts";
import { loadFixtureJourney } from "../src/server/challenge-store.ts";
import {
  currentDestCountry,
  currentShowDistance,
  getAdHocPublicState,
  nextAdHocRoute,
  submitAdHocGuess,
} from "../src/server/game-service.ts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const guest = "check-adhoc-" + Date.now();

  // 1) Match à la demande en base : 2 manches sur le fixture, distance masquée.
  const fixture = await loadFixtureJourney();
  if (!fixture) throw new Error("fixture indisponible");
  const routes = [1, 2].map((i) => ({
    routeIndex: i,
    originCityId: fixture.originCityId,
    destCityId: fixture.destCityId,
    journey: fixture.journey,
    totalDurationMin: fixture.journey.totalDurationMin,
  }));
  const match = await db.adHocMatch.create({
    data: {
      guestKey: guest,
      scope: "europe",
      difficulty: "normal",
      rounds: 2,
      showDistance: false,
      seed: "check-adhoc",
      routes: routes as unknown as Prisma.InputJsonValue,
    },
  });
  const session = await db.gameSession.create({
    data: { guestKey: guest, matchMode: "ON_DEMAND", adHocMatchId: match.id, status: "ACTIVE" },
  });
  await db.routeSession.create({
    data: { sessionId: session.id, routeIndex: 1, status: "ACTIVE" },
  });
  console.log("✅ match à la demande créé : 2 manches, showDistance=false, scope=europe");

  // 2) État public initial : routeCount 2, pas de fuite, distance masquée.
  let state = await getAdHocPublicState(guest);
  if (state.routeCount !== 2) throw new Error("routeCount != 2");
  if (state.showDistance !== false) throw new Error("showDistance devrait être false");
  if (state.matchScope !== "europe") throw new Error("matchScope devrait être europe");
  if (JSON.stringify(state).includes("Vienne")) throw new Error("❌ FUITE destination");
  if ((await currentDestCountry(guest)) !== null) throw new Error("europe → destCountry null attendu");
  if ((await currentShowDistance(guest)) !== false) throw new Error("showDistance=false attendu (currentShowDistance)");
  console.log("✅ état initial : route 1/2 ACTIVE, showDistance=false, matchScope=europe, anti-fuite OK");

  // 3) Proposition manquée (Paris) : la distance ne doit PAS être servie.
  const paris = await db.city.findFirst({ where: { name: "Paris" }, orderBy: { population: "desc" } });
  if (!paris) throw new Error("Paris introuvable en base");
  await sleep(950); // rate limit ~1 req/s
  state = await submitAdHocGuess(guest, paris.lat, paris.lng);
  if (state.guesses[0]?.distanceKm !== null) {
    throw new Error("distance servie malgré showDistance=false : " + state.guesses[0]?.distanceKm);
  }
  // Paris→Vienne ≈ 1030 km, périmètre europe → bande « très lointain » (≥1000).
  if (state.guesses[0]?.distanceBand?.key !== "tres-lointain") {
    throw new Error("bande floue incorrecte : " + JSON.stringify(state.guesses[0]?.distanceBand));
  }
  console.log(
    "✅ essai manqué : distanceKm=null, bande servie = « " +
      state.guesses[0]?.distanceBand?.label +
      " » (paramètre distance=0 respecté)",
  );

  // 4) Victoire manche 1 en visant la destination, puis passage au SUIVANT.
  const dest = await db.city.findUnique({ where: { id: fixture.destCityId } });
  if (!dest) throw new Error("destination du fixture introuvable");
  await sleep(950);
  state = await submitAdHocGuess(guest, dest.lat, dest.lng);
  // Essai manqué (Paris) puis victoire au 2ᵉ essai → 850 ×1.
  if (state.status !== "WON" || state.score !== 850) {
    throw new Error(`manche 1 : status=${state.status} score=${state.score} (attendu WON/850)`);
  }
  console.log("✅ manche 1 : WON score=850 (2ᵉ essai ×1) dest=" + state.destination?.name);

  state = await nextAdHocRoute(guest);
  if (state.routeIndex !== 2 || state.status !== "ACTIVE") {
    throw new Error(
      `❌ BUG nextAdHocRoute : routeIndex=${state.routeIndex} status=${state.status} (attendu 2/ACTIVE)`,
    );
  }
  console.log("✅ nextAdHocRoute → itinéraire 2/2 ACTIVE (bug 'passage au suivant' corrigé)");

  // 5) Manche 2 + fin du match (multiplicateur ×2 sur la 2ᵉ manche de 2).
  await sleep(950);
  state = await submitAdHocGuess(guest, dest.lat, dest.lng);
  // Manche 2 : victoire au 1ᵉʳ essai → 1000 ×2 (multiplicateur 2ᵉ manche de 2).
  if (state.status !== "WON" || state.score !== 2000) {
    throw new Error(`manche 2 : status=${state.status} score=${state.score} (attendu WON/2000)`);
  }
  if (!state.matchFinished) throw new Error("match non terminé après 2 manches");
  if (state.totalScore !== 2850) throw new Error("totalScore=" + state.totalScore + " (attendu 2850)");
  console.log("✅ manche 2 : WON score=2000 (1ᵉʳ essai ×2) — matchFinished=true total=2850");
  console.log("🎉 flux match à la demande OK (création → essais → nextRoute → fin)");
}

main()
  .catch((err) => {
    console.error(err);
    process.exitCode = 1;
  })
  .finally(() => db.$disconnect());
