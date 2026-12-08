// Bandes de distance « floues » (M6, distance=0) : chaque essai ne renvoie
// qu'un mot coloré. Seuils Europe : ≥2000 ultra lointain (noir), ≥1000 très
// lointain (rouge sombre), ≥500 lointain (rouge clair), ≥200 distance moyenne
// (orange), ≥100 proche (vert), <100 très proche (bleu). France : seuils /2.

import { describe, expect, it } from "vitest";
import {
  DISTANCE_BANDS,
  bandScaleForScope,
  distanceBandFor,
} from "../src/lib/format/distance-band.ts";

describe("distanceBandFor — périmètre Europe (scope null/europe)", () => {
  it("seuils europe : +2000 / +1000 / +500 / +200 / +100 / <100", () => {
    expect(distanceBandFor(2500, "europe").key).toBe("ultra");
    expect(distanceBandFor(2000, null).key).toBe("ultra"); // borne incluse
    expect(distanceBandFor(1999, "europe").key).toBe("tres-lointain");
    expect(distanceBandFor(1000, "europe").key).toBe("tres-lointain");
    expect(distanceBandFor(999, "europe").key).toBe("lointain");
    expect(distanceBandFor(500, "europe").key).toBe("lointain");
    expect(distanceBandFor(499, "europe").key).toBe("moyen");
    expect(distanceBandFor(200, "europe").key).toBe("moyen");
    expect(distanceBandFor(199, "europe").key).toBe("proche");
    expect(distanceBandFor(100, "europe").key).toBe("proche");
    expect(distanceBandFor(99, "europe").key).toBe("tres-proche");
    expect(distanceBandFor(0, "europe").key).toBe("tres-proche");
  });

  it("couleurs et libellés attendus", () => {
    expect(distanceBandFor(3000).label).toBe("ultra lointain");
    expect(distanceBandFor(3000).color).toBe("#101014"); // noir
    expect(distanceBandFor(1500).label).toBe("très lointain");
    expect(distanceBandFor(1500).color).toBe("#8b1e1e"); // rouge sombre
    expect(distanceBandFor(600).label).toBe("lointain");
    expect(distanceBandFor(600).color).toBe("#e4574f"); // rouge clair
    expect(distanceBandFor(300).label).toBe("distance moyenne");
    expect(distanceBandFor(300).color).toBe("#e8912d"); // orange
    expect(distanceBandFor(150).label).toBe("proche");
    expect(distanceBandFor(150).color).toBe("#3fb984"); // vert
    expect(distanceBandFor(50).label).toBe("très proche");
    expect(distanceBandFor(50).color).toBe("#4a90e2"); // bleu
  });
});

describe("distanceBandFor — périmètre France (seuils divisés par deux)", () => {
  it("france : +1000 / +500 / +250 / +100 / +50 / <50", () => {
    expect(bandScaleForScope("france")).toBe(0.5);
    expect(bandScaleForScope("europe")).toBe(1);
    expect(bandScaleForScope(null)).toBe(1);
    expect(distanceBandFor(1000, "france").key).toBe("ultra");
    expect(distanceBandFor(999, "france").key).toBe("tres-lointain");
    expect(distanceBandFor(500, "france").key).toBe("tres-lointain");
    expect(distanceBandFor(499, "france").key).toBe("lointain");
    expect(distanceBandFor(250, "france").key).toBe("lointain");
    expect(distanceBandFor(249, "france").key).toBe("moyen");
    expect(distanceBandFor(100, "france").key).toBe("moyen");
    expect(distanceBandFor(99, "france").key).toBe("proche");
    expect(distanceBandFor(50, "france").key).toBe("proche");
    expect(distanceBandFor(49, "france").key).toBe("tres-proche");
  });

  it("les 6 bandes sont couvertes, du plus loin au plus proche", () => {
    expect(DISTANCE_BANDS.map((b) => b.key)).toEqual([
      "ultra",
      "tres-lointain",
      "lointain",
      "moyen",
      "proche",
      "tres-proche",
    ]);
    // seuils décroissants
    for (let i = 1; i < DISTANCE_BANDS.length; i++) {
      expect(DISTANCE_BANDS[i - 1]!.minKm).toBeGreaterThan(DISTANCE_BANDS[i]!.minKm);
    }
  });
});
