// Filtrage paramétré par périmètre (M6) : SCOPE_FILTERS décrit chaque scope
// (prédicats départ/destination, tirage avion, bornes de distance) et
// selectAdHocPair ne dépend QUE du filtre reçu — ajouter un périmètre = ajouter
// une entrée dans SCOPE_FILTERS.

import { describe, expect, it } from "vitest";
import type { CityRecord } from "../src/lib/geo/types.ts";
import { SCOPE_FILTERS, destCountryForScope, selectAdHocPair } from "../src/server/scope-filters.ts";
import { minPopulationForDifficulty } from "../src/lib/on-demand.ts";

function city(id: string, country: string, population: number, hasTrainStation = false): CityRecord {
  // Coordonnées bien espacées (centaines de km) pour franchir les bornes de
  // distance du tirage (MIN_KM_FR = 100, MIN_KM_EU_AIR = 600…).
  return {
    id,
    name: "Ville-" + id,
    country,
    lat: 44 + Number(id) * 1.5,
    lng: Number(id) * 2.0,
    population,
    hasTrainStation,
    geohash: "u09",
  };
}

// Un petit corpus : départs FR avec gare, destinations FR et Europe.
const cities: CityRecord[] = [
  city("1", "FR", 200000, true), // Reims-like
  city("2", "FR", 60000, true), // départ possible
  city("3", "FR", 30000, false), // FR sans gare : ni départ ni… (dest FR ok)
  city("4", "FR", 5000, false), // petite ville FR
  city("5", "DE", 3000000, false), // Berlin-like (dest Europe)
  city("6", "ES", 80000, false), // dest Europe ≥ 50k
  city("7", "IT", 15000, false), // dest Europe < 20k
];

describe("SCOPE_FILTERS (périmètres paramétrés)", () => {
  it("chaque scope a un filtre complet (prédicats + bornes)", () => {
    for (const key of ["europe", "france"] as const) {
      const f = SCOPE_FILTERS[key];
      expect(typeof f.label).toBe("string");
      expect(typeof f.origin).toBe("function");
      expect(typeof f.destination).toBe("function");
      expect(typeof f.airAllowed).toBe("boolean");
      expect(f.minKm(false)).toBeLessThan(f.maxKm(false));
      expect(f.minKm(true)).toBeLessThan(f.maxKm(true));
    }
  });

  it("europe : départ FR avec gare, destination hors FR", () => {
    const f = SCOPE_FILTERS.europe;
    expect(f.origin(cities[0]!)).toBe(true);
    expect(f.origin(cities[3]!)).toBe(false); // FR mais sans gare
    expect(f.origin(cities[4]!)).toBe(false); // pas FR
    expect(f.destination(cities[4]!)).toBe(true); // DE
    expect(f.destination(cities[0]!)).toBe(false); // FR exclu
  });

  it("france : départ et destination en FR, jamais d'avion", () => {
    const f = SCOPE_FILTERS.france;
    expect(f.origin(cities[0]!)).toBe(true);
    expect(f.destination(cities[2]!)).toBe(true); // FR
    expect(f.destination(cities[4]!)).toBe(false); // DE exclu
    expect(f.airAllowed).toBe(false);
  });

  it("europe : avion possible (retenu dès qu'il est plus rapide que le terrestre)", () => {
    // À la demande, l'avion est autorisé selon l'empreinte carbone choisie ;
    // le tirage « sans contraintes » / « empreinte minimale » du QUOTIDIEN est
    // fait en amont, dans la config (dailyCarbonForSlot, daily-challenge.ts).
    expect(SCOPE_FILTERS.europe.airAllowed).toBe(true);
  });

  it("destCountry : filtre de pays des villes éligibles (carte + snap)", () => {
    expect(SCOPE_FILTERS.france.destCountry).toBe("FR"); // seules les villes FR
    expect(SCOPE_FILTERS.europe.destCountry).toBeNull(); // pas de restriction
    expect(destCountryForScope("france")).toBe("FR");
    expect(destCountryForScope("europe")).toBeNull();
  });
});

describe("selectAdHocPair (sélection paramétrée par le filtre)", () => {
  it("france : paire FR→FR, 100 % rail, dans les bornes de distance", () => {
    const pair = selectAdHocPair(
      cities,
      "seed-fr",
      SCOPE_FILTERS.france,
      minPopulationForDifficulty("hard"),
    );
    expect(pair).not.toBeNull();
    expect(pair!.origin.country).toBe("FR");
    expect(pair!.origin.hasTrainStation).toBe(true);
    expect(pair!.dest.country).toBe("FR");
    expect(pair!.allowAir).toBe(false);
  });

  it("europe + easy : destination hors FR ET population ≥ 50 000", () => {
    for (let attempt = 0; attempt < 5; attempt++) {
      const pair = selectAdHocPair(
        cities,
        "seed-eu",
        SCOPE_FILTERS.europe,
        minPopulationForDifficulty("easy"),
        attempt,
      );
      if (!pair) continue; // tirage hors bornes : on réessaie
      expect(pair.dest.country).not.toBe("FR");
      expect(pair.dest.population).toBeGreaterThanOrEqual(50000);
    }
  });

  it("le seuil de difficulté ne filtre QUE la destination ; le départ a son propre seuil fixe (≥ 50 000 hab.)", () => {
    // Avec easy (≥ 50 000), seules les villes 5 (DE, 3M) et 6 (ES, 80k) sont
    // des destinations possibles ; le départ est une ville FR avec gare ET
    // ≥ 50 000 hab. (villes 1 ou 2) — jamais une petite ville.
    for (let i = 0; i < 10; i++) {
      const pair = selectAdHocPair(
        cities,
        "seed-pop-" + i,
        SCOPE_FILTERS.europe,
        minPopulationForDifficulty("easy"),
      );
      if (!pair) continue;
      expect(["5", "6"]).toContain(pair.dest.id);
      expect(["1", "2"]).toContain(pair.origin.id);
      expect(pair.origin.population).toBeGreaterThanOrEqual(50000);
    }
  });

  it("une ville FR avec gare mais < 50 000 hab. n'est JAMAIS origine (corpus des villes possibles)", () => {
    const small = city("8", "FR", 30000, true); // gare, mais trop petite
    const corpus = [...cities, small];
    for (let i = 0; i < 10; i++) {
      const pair = selectAdHocPair(corpus, "seed-small-" + i, SCOPE_FILTERS.europe, 0);
      if (!pair) continue;
      expect(pair.origin.id).not.toBe("8");
      expect(pair.origin.population).toBeGreaterThanOrEqual(50000);
    }
    expect(SCOPE_FILTERS.europe.origin(small)).toBe(false);
    expect(SCOPE_FILTERS.france.origin(small)).toBe(false);
  });

  it("exclude : une paire déjà prise n'est jamais re-tirée", () => {
    const f = SCOPE_FILTERS.france;
    const exclude = new Set<string>();
    for (let i = 0; i < 6; i++) {
      const pair = selectAdHocPair(cities, "seed-x" + i, f, 0, 0, { exclude });
      if (!pair) break;
      const key = pair.origin.id + ">" + pair.dest.id;
      expect(exclude.has(key)).toBe(false);
      exclude.add(key);
    }
    expect(exclude.size).toBeGreaterThan(0);
  });

  it("aucune origine possible → null (filtre paramétré, pas de valeur en dur)", () => {
    const noGare = cities.map((c) => ({ ...c, hasTrainStation: false }));
    expect(
      selectAdHocPair(noGare, "seed", SCOPE_FILTERS.europe, 0),
    ).toBeNull();
  });

  it("empreinte carbone + périmètre : avion autorisé seulement si « unconstrained » ET périmètre européen", () => {
    const f = SCOPE_FILTERS.europe;
    const minPop = minPopulationForDifficulty("easy");
    for (let i = 0; i < 40; i++) {
      const seed = "seed-carbon-" + i;
      // « unconstrained » (ou option omise) en Europe : avion TOUJOURS autorisé
      // (décision déterministe — plus de tirage au sort), le plus rapide gagne.
      const free = selectAdHocPair(cities, seed, f, minPop, 0, { carbon: "unconstrained" });
      const omitted = selectAdHocPair(cities, seed, f, minPop);
      expect(free?.allowAir).toBe(true);
      expect(omitted?.allowAir).toBe(true); // option omise = unconstrained
      // « no-air » et « minimal » : jamais d'avion, quelle que soit la graine.
      expect(selectAdHocPair(cities, seed, f, minPop, 0, { carbon: "no-air" })?.allowAir).toBe(false);
      expect(selectAdHocPair(cities, seed, f, minPop, 0, { carbon: "minimal" })?.allowAir).toBe(false);
    }
    // France : jamais d'avion, même en « unconstrained ».
    const fr = selectAdHocPair(cities, "seed-fr-carbon", SCOPE_FILTERS.france, 0, 0, { carbon: "unconstrained" });
    expect(fr?.allowAir).toBe(false);
  });
});
