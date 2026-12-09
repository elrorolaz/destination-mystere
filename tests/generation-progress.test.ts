// Suivi de progression de la génération (écran de chargement) — module pur.

import { describe, expect, it } from "vitest";
import {
  beginProgress,
  failProgress,
  finishProgress,
  getProgress,
  setProgressStep,
} from "../src/server/generation-progress.ts";
import { FUN_FACTS, funFactAt } from "../src/lib/fun-facts.ts";
import { formatEta } from "../src/lib/generation-progress.ts";

describe("generation-progress — cycle de vie", () => {
  it("begin → étapes → finish : percent, étape courante, done", () => {
    beginProgress("t1", "create", ["Préparation", "Calcul", "Vérification"]);
    let p = getProgress("t1");
    expect(p?.phase).toBe("create");
    expect(p?.step).toBe("Préparation");
    expect(p?.percent).toBe(0);
    expect(p?.done).toBe(false);
    expect(p?.etaMs).not.toBeNull(); // ETA basée sur l'historique (2 s/étape par défaut)

    setProgressStep("t1", 1);
    p = getProgress("t1");
    expect(p?.step).toBe("Calcul");
    expect(p?.percent).toBe(33);

    setProgressStep("t1", 2);
    p = getProgress("t1");
    expect(p?.percent).toBe(67);
    expect(p?.step).toBe("Vérification");

    finishProgress("t1");
    p = getProgress("t1");
    expect(p?.done).toBe(true);
    expect(p?.percent).toBe(100);
    expect(p?.step).toBeNull();
    expect(p?.etaMs).toBeNull(); // plus d'ETA une fois terminé
  });

  it("fail : marque l'échec avec le message", () => {
    beginProgress("t2", "fill", ["Itinéraire 2/3 — calcul"]);
    failProgress("t2", "routeur indisponible");
    const p = getProgress("t2");
    expect(p?.failed).toBe(true);
    expect(p?.error).toBe("routeur indisponible");
    expect(p?.step).toBeNull();
  });

  it("clé inconnue → null", () => {
    expect(getProgress("inconnue")).toBeNull();
  });

  it("setProgressStep sur une progression terminée est sans effet", () => {
    beginProgress("t3", "fill", ["a", "b"]);
    finishProgress("t3");
    setProgressStep("t3", 0);
    expect(getProgress("t3")?.percent).toBe(100);
  });

  it("l'ETA diminue quand on avance dans les étapes", () => {
    beginProgress("t4", "create", ["a", "b", "c", "d"]);
    const eta0 = getProgress("t4")!.etaMs!;
    setProgressStep("t4", 3);
    const eta3 = getProgress("t4")!.etaMs!;
    expect(eta3).toBeLessThan(eta0);
  });
});

describe("fun facts / formatage ETA (écran de chargement)", () => {
  it("funFactAt boucle sur la liste", () => {
    expect(FUN_FACTS.length).toBeGreaterThan(5);
    expect(funFactAt(0)).toBe(FUN_FACTS[0]);
    expect(funFactAt(FUN_FACTS.length)).toBe(FUN_FACTS[0]);
    expect(funFactAt(-1)).toBe(FUN_FACTS[FUN_FACTS.length - 1]);
  });

  it("formatEta : « environ X s »", () => {
    expect(formatEta(null)).toBe("");
    expect(formatEta(500)).toBe("moins d'une seconde restante");
    expect(formatEta(5000)).toBe("environ 5 s restantes");
    expect(formatEta(1000)).toBe("environ 1 s restante");
  });
});
