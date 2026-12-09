// Configuration d'une partie à la demande (M6) : sérialisation / lecture des
// query params ?scope=…&difficulty=…&rounds=… transmises de /a-la-demande
// vers /jouer. Valeurs invalides → défauts ; tours bornés à 3..5.

import { describe, expect, it } from "vitest";
import {
  carbonForScope,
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

  it("aller-retour serialize → parse (Europe : carbon conservé)", () => {
    const config = { scope: "europe" as const, difficulty: "hard" as const, rounds: 5, showDistance: true, carbon: "no-air" as const };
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
      carbon: "minimal", // France → empreinte minimale imposée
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
      carbon: "unconstrained",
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
      carbon: "minimal",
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
          serializeOnDemandParams({ scope: "france", difficulty: "hard", rounds: 5, showDistance: false, carbon: "unconstrained" }),
        ),
      ),
    );
    expect(parsed).toEqual({ scope: "france", difficulty: "hard", rounds: 5, showDistance: false, carbon: "minimal" });
    expect(parsed.showDistance).toBe(false);
  });

  it("empreinte carbone : parsing, défaut, périmètre France imposé à « minimal »", () => {
    // défaut Europe = sans contraintes
    expect(parseOnDemandParams({}).carbon).toBe("unconstrained");
    expect(parseOnDemandParams({ carbon: "no-air" }).carbon).toBe("no-air");
    expect(parseOnDemandParams({ carbon: "minimal" }).carbon).toBe("minimal");
    // valeur invalide → défaut
    expect(parseOnDemandParams({ carbon: "light" }).carbon).toBe("unconstrained");
    // France : TOUJOURS « minimal », même si on demande autre chose
    expect(parseOnDemandParams({ scope: "france", carbon: "unconstrained" }).carbon).toBe("minimal");
    expect(parseOnDemandParams({ scope: "france", carbon: "no-air" }).carbon).toBe("minimal");
    expect(carbonForScope("france", "unconstrained")).toBe("minimal");
    expect(carbonForScope("europe", "no-air")).toBe("no-air");
    // sérialisation : France écrit carbon=minimal dans la query string
    const qs = serializeOnDemandParams({ scope: "france", difficulty: "normal", rounds: 3, showDistance: true, carbon: "unconstrained" });
    expect(new URLSearchParams(qs).get("carbon")).toBe("minimal");
    const qsEu = serializeOnDemandParams({ scope: "europe", difficulty: "normal", rounds: 3, showDistance: true, carbon: "no-air" });
    expect(new URLSearchParams(qsEu).get("carbon")).toBe("no-air");
  });

  it("hasOnDemandParams reconnaît aussi le paramètre distance", () => {
    expect(hasOnDemandParams({ distance: "0" })).toBe(true);
    expect(hasOnDemandParams({})).toBe(false);
  });

  it("matchBodyToConfig : le body JSON du client (showDistance boolean) est pris en compte", () => {
    // Body tel que GameScreen l'envoie à POST /api/match :
    expect(
      matchBodyToConfig({ scope: "europe", difficulty: "normal", rounds: 3, showDistance: false, carbon: "no-air" }),
    ).toEqual({ scope: "europe", difficulty: "normal", rounds: 3, showDistance: false, carbon: "no-air" });
    expect(
      matchBodyToConfig({ scope: "france", difficulty: "hard", rounds: 5, showDistance: true, carbon: "unconstrained" }),
    ).toEqual({ scope: "france", difficulty: "hard", rounds: 5, showDistance: true, carbon: "minimal" });
    // forme query string distance=0 aussi acceptée
    expect(matchBodyToConfig({ rounds: 4, distance: "0" }).showDistance).toBe(false);
    // défaut : distance affichée
    expect(matchBodyToConfig({}).showDistance).toBe(true);
  });
});
