import { describe, expect, it } from "vitest";
import { movementCost, paintTerrainRuns, terrainSeenBy, terrainVisibleRuns, type TerrainLayer } from "./terrain.js";

const G = { cellSize: 10, offsetX: 0, offsetY: 0 };

describe("paintTerrainRuns", () => {
  it("aggiunge e toglie celle, in forma canonica", () => {
    const added = paintTerrainRuns([], [0, 0, 4], "add");
    expect(added).toEqual([0, 0, 4]);
    expect(paintTerrainRuns(added, [0, 1, 2], "remove")).toEqual([0, 0, 1, 0, 2, 4]);
  });
});

describe("terrainSeenBy", () => {
  it("il GM vede sempre; i giocatori secondo la scelta del layer", () => {
    const player = { userId: "p1", role: "player" as const };
    const gm = { userId: "gm", role: "admin" as const };
    expect(terrainSeenBy({ kind: "gm" }, gm)).toBe(true);
    expect(terrainSeenBy({ kind: "gm" }, player)).toBe(false);
    expect(terrainSeenBy({ kind: "all" }, player)).toBe(true);
    expect(terrainSeenBy({ kind: "players", userIds: ["p1"] }, player)).toBe(true);
    expect(terrainSeenBy({ kind: "players", userIds: ["p2"] }, player)).toBe(false);
  });
});

describe("terrainVisibleRuns", () => {
  const layer: TerrainLayer = {
    sceneId: "s",
    geometry: G,
    runs: [0, 0, 3, 1, 0, 3],
    visibility: { kind: "all" },
  };

  it("senza restrizioni di vista (GM) è tutto il terreno", () => {
    expect(terrainVisibleRuns(layer, null, G, 100, 100)).toEqual([0, 0, 3, 1, 0, 3]);
  });

  it("per il giocatore è il terreno dentro le celle viste", () => {
    // Visto solo la riga 0, colonne 0-1.
    expect(terrainVisibleRuns(layer, [0, 0, 2], G, 100, 100)).toEqual([0, 0, 2]);
  });
});

describe("movementCost", () => {
  const difficult = [0, 1, 3]; // celle (1,0) e (2,0)
  it("ogni passo costa 1, il terreno difficile 2", () => {
    expect(movementCost([[0, 0], [1, 0]], difficult)).toBe(2);
    expect(movementCost([[0, 0], [0, 1], [1, 1]], difficult)).toBe(2);
    expect(movementCost([[0, 0], [1, 0], [2, 0], [3, 0]], difficult)).toBe(2 + 2 + 1);
  });

  it("un percorso senza passi non costa nulla", () => {
    expect(movementCost([], difficult)).toBe(0);
    expect(movementCost([[5, 5]], difficult)).toBe(0);
  });
});
