// Validation des points [lat, lng] (src/lib/geo/points.ts) : garde-fou contre
// les coordonnées invalides qui font planter MapLibre (« Invalid LngLat »).

import { describe, expect, it } from "vitest";
import { isValidLatLng, sanitizeLatLngs } from "../src/lib/geo/points.ts";

describe("isValidLatLng", () => {
  it("accepte les points WGS84 valides, rejette NaN et hors bornes", () => {
    expect(isValidLatLng([48.85, 2.35])).toBe(true);
    expect(isValidLatLng([-90, -180])).toBe(true);
    expect(isValidLatLng([90, 180])).toBe(true);
    expect(isValidLatLng([90.0001, 0])).toBe(false); // latitude hors bornes
    expect(isValidLatLng([0, 181])).toBe(false); // longitude hors bornes
    expect(isValidLatLng([NaN, 2.35])).toBe(false);
    expect(isValidLatLng([48.85, Infinity])).toBe(false);
    expect(isValidLatLng([48.85])).toBe(false);
    expect(isValidLatLng("48.85,2.35")).toBe(false);
    expect(isValidLatLng(null)).toBe(false);
  });
});

describe("sanitizeLatLngs", () => {
  it("garde les points valides et écarte les invalides", () => {
    expect(
      sanitizeLatLngs([
        [48.85, 2.35],
        [NaN, 2.4],
        [200, 2.5], // latitude absurde (polyline mal décodée)
        [49.0, 2.6],
      ]),
    ).toEqual([
      [48.85, 2.35],
      [49.0, 2.6],
    ]);
  });

  it("retourne [] si moins de 2 points valides (géométrie inutilisable)", () => {
    expect(sanitizeLatLngs([[NaN, NaN]])).toEqual([]);
    expect(sanitizeLatLngs([[48.85, 2.35]])).toEqual([]);
    expect(sanitizeLatLngs([])).toEqual([]);
  });
});
