// Configuration d'une partie à la demande (M6) : sérialisation / lecture des
// query params ?scope=…&difficulty=…&rounds=… transmises de /a-la-demande
// vers /jouer. Valeurs invalides → défauts ; tours bornés à 3..5.

import { describe, expect, it } from "vitest";
import {
  hasOnDemandParams,
  matchBodyToConfig,
  ON_DEMAND_DEFAULTS,
  ON_DEMAND_ROUNDS_MAX,
  ON_DEMAND_ROUNDS_MIN,
  parseOnDemandParams,
  serializeOnDemandParams,
} from "../src/lib/on-demand.ts";

describe("on-demand config (query params)", () => {
  it("valeurs par défaut quand aucun paramètre", () => {
    expect(parseOnDemandParams({})).toEqual(ON_DEMAND_DEFAULTS);
  });

  it("aller-retour serialize → parse", () => {
    const config = { scope: "france" as const, difficulty: "hard" as const, rounds: 5, showDistance: true };
    const parsed = parseOnDemandParams(
      Object.fromEntries(new URLSearchParams(serializeOnDemandParams(config))),
    );
    expect(parsed).toEqual(config);
  });

  it("périmètre et difficulté valides reconnus", () => {
    expect(parseOnDemandParams({ scope: "france", difficulty: "easy", rounds: "4" })).toEqual({
      scope: "france",
      difficulty: "easy",
      rounds: 4,
      showDistance: true,
    });
    expect(parseOnDemandParams({ scope: "europe", difficulty: "normal", rounds: "3" }).scope).toBe(
      "europe",
    );
  });

  it("valeurs invalides → défauts (jamais d'erreur)", () => {
    expect(parseOnDemandParams({ scope: "mars", difficulty: "extreme", rounds: "99" })).toEqual({
      scope: "europe",
      difficulty: "normal",
      rounds: ON_DEMAND_ROUNDS_MAX, // borné à 5
      showDistance: true,
    });
    expect(parseOnDemandParams({ rounds: "1" }).rounds).toBe(ON_DEMAND_ROUNDS_MIN); // borné à 3
    expect(parseOnDemandParams({ rounds: "abc" }).rounds).toBe(ON_DEMAND_DEFAULTS.rounds);
    expect(parseOnDemandParams({ rounds: "4.5" }).rounds).toBe(ON_DEMAND_DEFAULTS.rounds);
  });

  it("tableau de valeurs (Next peut en recevoir) → prend la première", () => {
    expect(parseOnDemandParams({ scope: ["france", "europe"], rounds: ["5", "3"] })).toEqual({
      scope: "france",
      difficulty: "normal",
      rounds: 5,
      showDistance: true,
    });
  });

  it("paramètre distance : 0 masque la distance au but, le reste l'affiche", () => {
    expect(parseOnDemandParams({ distance: "0" }).showDistance).toBe(false);
    expect(parseOnDemandParams({ distance: "1" }).showDistance).toBe(true);
    expect(parseOnDemandParams({ distance: "oui" }).showDistance).toBe(true);
    expect(parseOnDemandParams({}).showDistance).toBe(true);
    // aller-retour avec showDistance=false
    const parsed = parseOnDemandParams(
      Object.fromEntries(
        new URLSearchParams(
          serializeOnDemandParams({ scope: "france", difficulty: "hard", rounds: 5, showDistance: false }),
        ),
      ),
    );
    expect(parsed).toEqual({ scope: "france", difficulty: "hard", rounds: 5, showDistance: false });
    expect(parsed.showDistance).toBe(false);
  });

  it("hasOnDemandParams reconnaît aussi le paramètre distance", () => {
    expect(hasOnDemandParams({ distance: "0" })).toBe(true);
    expect(hasOnDemandParams({})).toBe(false);
  });

  it("matchBodyToConfig : le body JSON du client (showDistance boolean) est pris en compte", () => {
    // Body tel que GameScreen l'envoie à POST /api/match :
    expect(
      matchBodyToConfig({ scope: "europe", difficulty: "normal", rounds: 3, showDistance: false }),
    ).toEqual({ scope: "europe", difficulty: "normal", rounds: 3, showDistance: false });
    expect(
      matchBodyToConfig({ scope: "france", difficulty: "hard", rounds: 5, showDistance: true }),
    ).toEqual({ scope: "france", difficulty: "hard", rounds: 5, showDistance: true });
    // forme query string distance=0 aussi acceptée
    expect(matchBodyToConfig({ rounds: 4, distance: "0" }).showDistance).toBe(false);
    // défaut : distance affichée
    expect(matchBodyToConfig({}).showDistance).toBe(true);
  });
});
