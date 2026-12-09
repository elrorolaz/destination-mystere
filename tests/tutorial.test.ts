// Panneaux du tutoriel (M6) : logique pure de src/lib/tutorial.ts —
// panneau de démarrage, panneau distance après la 1ʳᵉ tentative, un
// panneau par indice débloqué, et respect des panneaux déjà validés.

import { describe, expect, it } from "vitest";
import { TUTORIAL_PANEL_KEYS, tutorialPanelsFor } from "../src/lib/tutorial.ts";

function stateWith(overrides: Record<string, unknown>) {
  return {
    status: "ACTIVE",
    attemptCount: 0,
    guesses: [],
    hints: [],
    showDistance: true,
    ...overrides,
  } as never;
}

describe("tutorialPanelsFor — démarrage", () => {
  it("affiche le panneau de principe quand la partie est active avec 0 essai", () => {
    const panels = tutorialPanelsFor(stateWith({}), new Set());
    expect(panels.map((p) => p.key)).toEqual(["start"]);
    expect(panels[0]!.body).toContain("ville de départ");
    expect(panels[0]!.body).toContain("durée");
    expect(panels[0]!.body).toContain("essais restants");
  });

  it("n'affiche plus le panneau de démarrage après la 1ʳᵉ tentative", () => {
    const panels = tutorialPanelsFor(
      stateWith({ attemptCount: 1, guesses: [{}] }),
      new Set(),
    );
    expect(panels.map((p) => p.key)).not.toContain("start");
  });

  it("n'affiche rien quand la manche est terminée et aucun panneau n'est dû", () => {
    const panels = tutorialPanelsFor(
      stateWith({ status: "WON", attemptCount: 3, guesses: [{}, {}, {}] }),
      new Set(["dist"]),
    );
    expect(panels).toEqual([]);
  });
});

describe("tutorialPanelsFor — panneau distance après la 1ʳᵉ tentative", () => {
  it("explique la distance en km quand showDistance est vrai", () => {
    const panels = tutorialPanelsFor(
      stateWith({ attemptCount: 1, guesses: [{}], showDistance: true }),
      new Set(["start"]),
    );
    expect(panels.map((p) => p.key)).toEqual(["dist"]);
    expect(panels[0]!.body).toContain("km");
  });

  it("explique la bande colorée quand la distance est masquée", () => {
    const panels = tutorialPanelsFor(
      stateWith({ attemptCount: 1, guesses: [{}], showDistance: false }),
      new Set(["start"]),
    );
    expect(panels[0]!.key).toBe("dist");
    expect(panels[0]!.body).toContain("ultra lointain");
    expect(panels[0]!.body).toContain("très proche");
    expect(panels[0]!.body).not.toContain("km du but");
  });

  it("n'affiche le panneau distance qu'après au moins une tentative", () => {
    const panels = tutorialPanelsFor(stateWith({ guesses: [] }), new Set(["start"]));
    expect(panels.map((p) => p.key)).not.toContain("dist");
  });
});

describe("tutorialPanelsFor — panneaux des indices débloqués", () => {
  const hints = [
    { key: "A", title: "Indice A", body: "Contenu A" },
    { key: "B", title: "Indice B", body: "Contenu B" },
  ] as never;

  it("un panneau par indice débloqué, dans l'ordre, mentionnant le panneau Indices", () => {
    const panels = tutorialPanelsFor(
      stateWith({ attemptCount: 3, guesses: [{}, {}, {}], hints }),
      new Set(["start", "dist"]),
    );
    expect(panels.map((p) => p.key)).toEqual(["A", "B"]);
    expect(panels[0]!.body).toContain("Contenu A");
    expect(panels[0]!.body).toContain("Indices");
  });

  it("ignore les indices déjà validés", () => {
    const panels = tutorialPanelsFor(
      stateWith({ attemptCount: 3, guesses: [{}, {}, {}], hints }),
      new Set(["start", "dist", "A"]),
    );
    expect(panels.map((p) => p.key)).toEqual(["B"]);
  });

  it("ordre relatif : dist avant les indices (start n'est dû qu'avec 0 essai)", () => {
    const panels = tutorialPanelsFor(
      stateWith({ attemptCount: 2, guesses: [{}, {}], hints: [hints[0]] }),
      new Set(),
    );
    expect(panels.map((p) => p.key)).toEqual(["dist", "A"]);
  });
});

describe("TUTORIAL_PANEL_KEYS", () => {
  it("couvre start, dist et les 5 indices", () => {
    expect([...TUTORIAL_PANEL_KEYS].sort()).toEqual(["A", "B", "C", "D", "E", "dist", "start"]);
  });
});
