// Défi QUOTIDIEN = partie à la demande dont la config est dérivée de la date
// (spécification §6.2) : périmètre « europe », difficulté échelonnée par
// slot (paramètre `difficulty`), empreinte carbone tirée au sort à chaque
// itinéraire (« sans contraintes » / « empreinte minimale »), génération
// déléguée au même programme que la partie à la demande (selectAdHocPair +
// SCOPE_FILTERS). Ces tests couvrent la partie PURE (config dérivée + sélection
// de paire via le filtre europe).

import { describe, expect, it } from "vitest";
import { haversineKm } from "../src/lib/geo/haversine.ts";
import type { CityRecord } from "../src/lib/geo/types.ts";
import { ROUTE_COUNT } from "../src/lib/game-types.ts";
import {
  difficultyForSlot,
  minPopulationForDifficulty,
} from "../src/lib/on-demand.ts";
import {
  dailyCarbonForSlot,
  dailyConfigForSlot,
  MINIMAL_CARBON_PROBABILITY,
  minPopulationForSlot,
} from "../src/server/daily-challenge.ts";
import {
  MAX_KM_EU,
  MAX_KM_EU_TRAIN,
  MIN_KM_EU_AIR,
  MIN_KM_EU_TRAIN,
  SCOPE_FILTERS,
  selectAdHocPair,
} from "../src/server/scope-filters.ts";

function city(
  id: string,
  name: string,
  country: string,
  lat: number,
  lng: number,
  population: number,
  hasTrainStation: boolean,
): CityRecord {
  return { id, name, country, lat, lng, population, hasTrainStation, geohash: "u0" + id };
}

// Origines françaises avec gare + destinations européennes.
const cities: CityRecord[] = [
  city("o1", "Reims", "FR", 49.2583, 4.0317, 180000, true),
  city("o2", "Lyon", "FR", 45.764, 4.8357, 520000, true),
  city("o3", "Lille", "FR", 50.6292, 3.0573, 230000, true),
  city("o4", "Nantes", "FR", 47.2184, -1.5536, 320000, true),
  city("o5", "Bordeaux", "FR", 44.8378, -0.5792, 260000, true),
  city("dfr1", "Marseille", "FR", 43.2965, 5.3698, 870000, true),
  city("deu1", "Vienne", "AT", 48.2082, 16.3738, 1900000, true),
  city("deu2", "Munich", "DE", 48.1351, 11.582, 1480000, true),
  city("deu3", "Istanbul", "TR", 41.0082, 28.9784, 15800000, false),
  city("deu4", "Barcelone", "ES", 41.3851, 2.1734, 1620000, true),
  city("deu5", "Amsterdam", "NL", 52.3676, 4.9041, 870000, true),
  city("deu6", "Varsovie", "PL", 52.2297, 21.0122, 1860000, true),
  // Villes sans gare / petites : jamais origines (sans gare), et filtrées
  // comme destinations selon le seuil de difficulté.
  city("x1", "Village", "FR", 48.0, 4.0, 6000, false),
  city("x2", "Hameau", "DE", 48.5, 8.0, 8000, false),
  // Petite ville AVEC gare : jamais ORIGINE (corpus des villes possibles =
  // ≥ 50 000 hab.), et destination seulement à partir du slot 3 (seuil 0).
  city("x3", "Petite-Ville", "FR", 48.95, 4.5, 9000, true),
];

/** Paire déterministe du slot, tirée par le programme partagé (filtre europe). */
function dailyPair(dateKey: string, slot: number, attempt = 0, exclude?: ReadonlySet<string>) {
  const config = dailyConfigForSlot(dateKey, slot);
  return selectAdHocPair(
    cities,
    dateKey + "#r" + slot,
    SCOPE_FILTERS.europe,
    minPopulationForSlot(slot),
    attempt,
    { carbon: config.carbon, exclude },
  );
}

describe("config quotidienne dérivée de la date (un seul programme)", () => {
  it("périmètre europe, 3 manches, distance affichée — la config d'une partie à la demande", () => {
    for (let slot = 1; slot <= ROUTE_COUNT; slot++) {
      const config = dailyConfigForSlot("2026-11-21", slot);
      expect(config.scope).toBe("europe");
      expect(config.rounds).toBe(ROUTE_COUNT);
      expect(config.showDistance).toBe(true);
      expect(["unconstrained", "minimal"]).toContain(config.carbon);
    }
  });

  it("difficulté échelonnée = paramètre difficulty (easy → normal → hard, une seule table)", () => {
    expect(difficultyForSlot(1)).toBe("easy");
    expect(difficultyForSlot(2)).toBe("normal");
    expect(difficultyForSlot(3)).toBe("hard");
    for (let slot = 1; slot <= ROUTE_COUNT; slot++) {
      expect(dailyConfigForSlot("2026-11-21", slot).difficulty).toBe(difficultyForSlot(slot));
      // minPopulationForSlot n'est que minPopulationForDifficulty(difficultyForSlot(slot)).
      expect(minPopulationForSlot(slot)).toBe(
        minPopulationForDifficulty(difficultyForSlot(slot)),
      );
    }
  });

  it("minPopulationForSlot : 50 000 / 20 000 / 0 pour les slots 1/2/3 (borné hors plage)", () => {
    expect(minPopulationForSlot(1)).toBe(50000);
    expect(minPopulationForSlot(2)).toBe(20000);
    expect(minPopulationForSlot(3)).toBe(0);
    expect(minPopulationForSlot(0)).toBe(50000);
    expect(minPopulationForSlot(99)).toBe(0);
  });
});

describe("tirage au sort de l'empreinte carbone à chaque itinéraire", () => {
  it("déterministe : même date + même slot → même empreinte", () => {
    for (let slot = 1; slot <= ROUTE_COUNT; slot++) {
      expect(dailyCarbonForSlot("2026-11-21", slot)).toBe(dailyCarbonForSlot("2026-11-21", slot));
    }
  });

  it("les deux modes sont tirés : ~40 % « empreinte minimale » (MINIMAL_CARBON_PROBABILITY)", () => {
    expect(MINIMAL_CARBON_PROBABILITY).toBe(0.4);
    let minimal = 0;
    const n = 400;
    for (let i = 0; i < n; i++) {
      const key =
        "2027-" + String(Math.floor(i / 28) + 1).padStart(2, "0") + "-" +
        String((i % 28) + 1).padStart(2, "0");
      if (dailyCarbonForSlot(key, (i % ROUTE_COUNT) + 1) === "minimal") minimal++;
    }
    const freq = minimal / n;
    expect(freq).toBeGreaterThan(0.3);
    expect(freq).toBeLessThan(0.5);
  });

  it("seul « unconstrained » autorise l'avion ; « minimal » est 100 % terrestre", () => {
    const seen = new Set<string>();
    for (let day = 1; day <= 60; day++) {
      const key = "2028-06-" + String(day).padStart(2, "0");
      for (let slot = 1; slot <= ROUTE_COUNT; slot++) {
        const carbon = dailyCarbonForSlot(key, slot);
        seen.add(carbon);
        const pair = dailyPair(key, slot);
        if (pair) expect(pair.allowAir).toBe(carbon === "unconstrained");
      }
    }
    expect(seen.has("minimal")).toBe(true);
    expect(seen.has("unconstrained")).toBe(true);
  });
});

describe("sélection de la paire (programme partagé avec la partie à la demande)", () => {
  it("même date → même duo (rejouable à l'identique, §6.2)", () => {
    const a = dailyPair("2026-11-21", 1);
    const b = dailyPair("2026-11-21", 1);
    expect(a).not.toBeNull();
    expect(a!.origin.id).toBe(b!.origin.id);
    expect(a!.dest.id).toBe(b!.dest.id);
    expect(a!.allowAir).toBe(b!.allowAir);
  });

  it("périmètre Europe : origine FR avec gare, destination HORS France, bornes de distance selon l'empreinte", () => {
    let drawn = 0;
    for (let day = 1; day <= 28; day++) {
      const key = "2026-11-" + String(day).padStart(2, "0");
      for (let slot = 1; slot <= ROUTE_COUNT; slot++) {
        const pair = dailyPair(key, slot);
        if (!pair) continue; // tirage hors bornes : on réessaie une autre date
        drawn++;
        expect(pair.origin.country).toBe("FR");
        expect(pair.origin.hasTrainStation).toBe(true);
        expect(pair.dest.country).not.toBe("FR"); // jamais de destination en France
        expect(pair.dest.population).toBeGreaterThanOrEqual(minPopulationForSlot(slot));
        expect(pair.origin.id).not.toBe(pair.dest.id);
        const km = haversineKm(pair.origin.lat, pair.origin.lng, pair.dest.lat, pair.dest.lng);
        if (pair.allowAir) {
          // « sans contraintes » : bornes avion (un vol n'est envisagé que assez loin).
          expect(km).toBeGreaterThanOrEqual(MIN_KM_EU_AIR);
          expect(km).toBeLessThanOrEqual(MAX_KM_EU);
        } else {
          // « empreinte minimale » : Europe 100 % terrestre, bornes « train ».
          expect(km).toBeGreaterThanOrEqual(MIN_KM_EU_TRAIN);
          expect(km).toBeLessThanOrEqual(MAX_KM_EU_TRAIN);
        }
      }
    }
    expect(drawn).toBeGreaterThan(28); // la plupart des tirages aboutissent
  });

  it("des dates différentes donnent des duos variés", () => {
    const pairs = new Set<string>();
    for (let day = 1; day <= 20; day++) {
      const p = dailyPair("2026-12-" + String(day).padStart(2, "0"), 1);
      if (p) pairs.add(p.origin.id + ">" + p.dest.id);
    }
    expect(pairs.size).toBeGreaterThan(3);
  });

  it("null si aucune origine française avec gare", () => {
    const noStation = cities.filter((c) => !c.hasTrainStation);
    expect(
      selectAdHocPair(noStation, "2026-11-21#r1", SCOPE_FILTERS.europe, 0, 0, {
        carbon: dailyCarbonForSlot("2026-11-21", 1),
      }),
    ).toBeNull();
  });

  it("exclude : une paire déjà prise par un autre itinéraire du jour n'est jamais re-tirée", () => {
    const key = "2026-11-21";
    const first = dailyPair(key, 1);
    expect(first).not.toBeNull();
    const excluded = new Set([first!.origin.id + ">" + first!.dest.id]);
    const taken = first!.origin.id + ">" + first!.dest.id;
    for (let attempt = 0; attempt < 25; attempt++) {
      const p = dailyPair(key, 1, attempt, excluded);
      if (p) expect(p.origin.id + ">" + p.dest.id).not.toBe(taken);
    }
  });

  it("les graines par slot (date#rN) produisent des tirages déterministes et distincts dans une journée", () => {
    let distinctDays = 0;
    for (let day = 1; day <= 30; day++) {
      const key = "2026-12-" + String(day).padStart(2, "0");
      const seen = new Set<string>();
      let ok = true;
      for (let slot = 1; slot <= ROUTE_COUNT; slot++) {
        const p = dailyPair(key, slot, 0, seen);
        if (!p) continue;
        const pairKey = p.origin.id + ">" + p.dest.id;
        if (seen.has(pairKey)) ok = false;
        seen.add(pairKey);
      }
      if (ok) distinctDays++;
    }
    expect(distinctDays).toBe(30);
  });
});

describe("échelonnement de la difficulté sur les 3 itinéraires", () => {
  it("slot 1 (minPopulation 50 000) : jamais de petite ville comme DESTINATION", () => {
    for (let day = 1; day <= 40; day++) {
      const key = "2027-01-" + String(day).padStart(2, "0");
      for (let slot = 1; slot <= ROUTE_COUNT; slot++) {
        const p = dailyPair(key, slot);
        if (!p) continue;
        expect(p.dest.population).toBeGreaterThanOrEqual(minPopulationForSlot(slot));
      }
    }
  });

  it("l'ORIGINE est toujours dans le corpus des villes possibles : FR + gare + ≥ 50 000 hab.", () => {
    // x3 = Petite-Ville, 9 000 hab., gare : jamais origine (trop petite), même
    // au slot 3 où la destination peut être petite.
    for (let day = 1; day <= 60; day++) {
      const key = "2027-04-" + String(day).padStart(2, "0");
      for (let slot = 1; slot <= ROUTE_COUNT; slot++) {
        const p = dailyPair(key, slot);
        if (!p) continue;
        expect(p.origin.country).toBe("FR");
        expect(p.origin.hasTrainStation).toBe(true);
        expect(p.origin.population).toBeGreaterThanOrEqual(50000);
        expect(p.origin.id).not.toBe("x3");
        expect(p.origin.id).not.toBe("x1");
      }
    }
  });

  it("slot 3 (0) : toutes les villes du corpus sont éligibles comme destination", () => {
    let sawSmall = false;
    for (let day = 1; day <= 60 && !sawSmall; day++) {
      const key = "2027-03-" + String(day).padStart(2, "0");
      const p = dailyPair(key, 3);
      if (p && p.dest.population < 20000) sawSmall = true;
    }
    expect(sawSmall).toBe(true);
  });
});
