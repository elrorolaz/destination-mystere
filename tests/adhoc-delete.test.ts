// Régression P2025 « No record was found for a delete. » : la suppression d'un
// match actif (POST /api/match avec une autre config, tutoriel, DELETE
// /api/session) utilisait gameSession.delete / adHocMatch.delete, qui lève
// cette erreur si la session a déjà été supprimée entre-temps — typiquement
// deux requêtes concurrentes (rechargement rapide de /jouer, double onglet).
// Les suppressions passent désormais par deleteMany (idempotent) : ce test
// branche un espion qui plante si un delete() est encore appelé.

import { describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
  calls: [] as string[],
  p2025: Object.assign(new Error("No record was found for a delete."), { code: "P2025" }),
}));

vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (name === "dm_guest" ? { value: "guest-test" } : undefined),
  }),
}));

vi.mock("../src/lib/db.ts", () => ({
  db: {
    gameSession: {
      findUnique: async () => ({ id: "s-ghost", guestKey: "guest-test" }),
      delete: async () => {
        h.calls.push("gameSession.delete");
        throw h.p2025;
      },
      deleteMany: async () => {
        h.calls.push("gameSession.deleteMany");
        return { count: 0 };
      },
    },
    routeSession: {
      findMany: async () => [] as Array<{ id: string }>,
      deleteMany: async () => ({ count: 0 }),
    },
    guess: {
      deleteMany: async () => ({ count: 0 }),
    },
    adHocMatch: {
      delete: async () => {
        h.calls.push("adHocMatch.delete");
        throw h.p2025;
      },
      deleteMany: async () => {
        h.calls.push("adHocMatch.deleteMany");
        return { count: 0 };
      },
    },
  },
}));

vi.mock("../src/server/challenge-store.ts", () => ({
  loadFixtureJourney: async () => null,
  challengeDateFromKey: (key: string) => new Date(key + "T00:00:00+02:00"),
}));

import { deleteAdHocSession } from "../src/server/ad-hoc-match.ts";
import { resetTodaysSession } from "../src/server/game-service.ts";

describe("deleteAdHocSession — idempotent (régression P2025)", () => {
  it("ne plante pas si la session/le match ont déjà été supprimés (deleteMany, jamais delete)", async () => {
    h.calls.length = 0;
    await expect(deleteAdHocSession("s-ghost", "m-ghost")).resolves.toBeUndefined();
    expect(h.calls).toContain("gameSession.deleteMany");
    expect(h.calls).toContain("adHocMatch.deleteMany");
    expect(h.calls).not.toContain("gameSession.delete");
    expect(h.calls).not.toContain("adHocMatch.delete");
  });

  it("fonctionne aussi sans match associé (matchId null)", async () => {
    h.calls.length = 0;
    await expect(deleteAdHocSession("s-ghost", null)).resolves.toBeUndefined();
    expect(h.calls).toContain("gameSession.deleteMany");
    expect(h.calls).not.toContain("adHocMatch.deleteMany");
  });
});

describe("resetTodaysSession — idempotent (régression P2025)", () => {
  it("ne plante pas si la session du jour a déjà été supprimée par une requête concurrente", async () => {
    h.calls.length = 0;
    await expect(resetTodaysSession("guest-test")).resolves.toBeUndefined();
    expect(h.calls).toContain("gameSession.deleteMany");
    expect(h.calls).not.toContain("gameSession.delete");
  });
});
