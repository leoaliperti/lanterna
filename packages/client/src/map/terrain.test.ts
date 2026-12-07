import { describe, expect, it } from "vitest";
import { cellsOfShape, mergeTerrain } from "./terrain";

const grid = { cellSize: 50, offsetX: 0, offsetY: 0 };

describe("terreno difficile", () => {
  it("un rettangolo copre le celle i cui centri stanno dentro", () => {
    // da (0,0) a (100,50): centri (25,25) e (75,25) dentro; la riga sotto no.
    expect(cellsOfShape({ kind: "rect", x: 0, y: 0, width: 100, height: 50 }, grid, 500, 500)).toEqual([0, 0, 1, 0]);
  });

  it("un cerchio prende le celle il cui centro è nel raggio", () => {
    const cells = cellsOfShape({ kind: "circle", x: 75, y: 75, radius: 30 }, grid, 500, 500);
    expect(cells).toContain(1);
    expect(cells.length).toBeGreaterThan(0);
    expect(cells.length % 2).toBe(0);
  });

  it("un poligono (triangolo) segue il suo contorno", () => {
    const tri = cellsOfShape({ kind: "polygon", points: [0, 0, 200, 0, 0, 200] }, grid, 500, 500);
    expect(tri).toContain(0);
    expect(tri).not.toContain(3); // cella (3,3) è fuori dal triangolo
  });

  it("dipingere aggiunge, togliere rimuove, senza doppioni, in ordine canonico", () => {
    const first = mergeTerrain([], [1, 0, 0, 0], true);
    expect(first).toEqual([0, 0, 1, 0]);
    expect(mergeTerrain(first, [1, 0], true)).toEqual([0, 0, 1, 0]);
    expect(mergeTerrain(first, [0, 0], false)).toEqual([1, 0]);
  });
});
