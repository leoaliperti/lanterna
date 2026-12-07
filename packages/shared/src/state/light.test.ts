import { describe, expect, it } from "vitest";
import { FogGeometrySchema, isCellRevealed, type FogGeometry, type FogMask } from "./fog.js";
import {
  LightLayerSchema,
  convertRuns,
  hasDarkness,
  lightedMask,
  paintLightRuns,
  sightSourceOf,
  visibleCellRuns,
} from "./light.js";

const G: FogGeometry = { cellSize: 10, offsetX: 0, offsetY: 0 };
const W = 100;
const H = 100;
/** Metà destra (colonne 5-9) di tutte le righe, al buio. */
const RIGHT_DARK = Array.from({ length: 10 }, (_, r) => [r, 5, 10]).flat();
const ALL_REVEALED: FogMask = { base: "revealed", runs: [] };

describe("LightLayerSchema", () => {
  it("accetta penombra e buio disgiunti", () => {
    const r = LightLayerSchema.safeParse({
      sceneId: "s1",
      geometry: { cellSize: 10, offsetX: 0, offsetY: 0 },
      dim: [0, 0, 2],
      dark: [0, 2, 4],
    });
    expect(r.success).toBe(true);
  });

  it("rifiuta penombra e buio sovrapposti", () => {
    const r = LightLayerSchema.safeParse({
      sceneId: "s1",
      geometry: { cellSize: 10, offsetX: 0, offsetY: 0 },
      dim: [0, 0, 3],
      dark: [0, 2, 4],
    });
    expect(r.success).toBe(false);
  });

  it("la geometria è quella della nebbia (offset minore della cella)", () => {
    expect(FogGeometrySchema.safeParse({ cellSize: 10, offsetX: 10, offsetY: 0 }).success).toBe(false);
  });
});

describe("paintLightRuns", () => {
  const cells = [1, 0, 3]; // riga 1, colonne 0-2

  it("penombra toglie dal buio le celle dipinte", () => {
    const out = paintLightRuns([], [1, 0, 3], cells, "dim");
    expect(out.dim).toEqual([1, 0, 3]);
    expect(out.dark).toEqual([]);
  });

  it("buio toglie dalla penombra le celle dipinte", () => {
    const out = paintLightRuns([1, 0, 3], [], cells, "dark");
    expect(out.dim).toEqual([]);
    expect(out.dark).toEqual([1, 0, 3]);
  });

  it("luce intensa toglie le celle da entrambi i livelli", () => {
    const out = paintLightRuns([0, 0, 5], [1, 0, 3], cells, "bright");
    expect(out.dim).toEqual([0, 0, 5]);
    expect(out.dark).toEqual([]);
  });

  it("penombra e buio restano disgiunti dopo ogni pennellata", () => {
    const a = paintLightRuns([], [], [0, 0, 4], "dark");
    const b = paintLightRuns(a.dim, a.dark, [0, 2, 6], "dim");
    expect(b.dark).toEqual([0, 0, 2]);
    expect(b.dim).toEqual([0, 2, 6]);
    expect(LightLayerSchema.safeParse({ sceneId: "s", geometry: G, ...b }).success).toBe(true);
  });
});

describe("visibleCellRuns e lightedMask", () => {
  it("senza sorgenti si vede solo la luce intensa", () => {
    const visible = visibleCellRuns(G, W, H, RIGHT_DARK, []);
    const m = lightedMask(ALL_REVEALED, G, W, H, visible);
    expect(isCellRevealed(m, 2, 3)).toBe(true);
    expect(isCellRevealed(m, 7, 3)).toBe(false);
  });

  it("la scurovisione (cerchio) rivela le celle al buio entro il raggio", () => {
    // Sorgente in (75, 55): la cella (7, 5) è al centro, (9, 5) è a 20 px (fuori dal raggio 12).
    const visible = visibleCellRuns(G, W, H, RIGHT_DARK, [{ x: 75, y: 55, radius: 12 }]);
    const m = lightedMask(ALL_REVEALED, G, W, H, visible);
    expect(isCellRevealed(m, 7, 5)).toBe(true);
    expect(isCellRevealed(m, 9, 5)).toBe(false);
  });

  it("una cella è vista solo se anche rivelata dalla nebbia", () => {
    const covered: FogMask = { base: "covered", runs: [0, 0, 10] }; // solo la riga 0 rivelata
    const visible = visibleCellRuns(G, W, H, [], []); // tutto in luce
    const m = lightedMask(covered, G, W, H, visible);
    expect(isCellRevealed(m, 3, 0)).toBe(true);
    expect(isCellRevealed(m, 3, 1)).toBe(false);
  });

  it("la nebbia non rivela mai celle non rivelate, anche se illuminate", () => {
    const covered: FogMask = { base: "covered", runs: [] };
    const visible = visibleCellRuns(G, W, H, RIGHT_DARK, [{ x: 75, y: 55, radius: 40 }]);
    const m = lightedMask(covered, G, W, H, visible);
    expect(isCellRevealed(m, 2, 3)).toBe(false);
    expect(m.runs).toEqual([]);
  });
});

describe("sightSourceOf", () => {
  it("usa il maggiore tra scurovisione e luce emessa, in pixel", () => {
    const s = sightSourceOf({ x: 10, y: 20, vision: { darkvision: 60, bright: 20, dim: 20 } }, 2);
    expect(s).toEqual({ x: 10, y: 20, radius: 120 });
    const lamp = sightSourceOf({ x: 0, y: 0, vision: { darkvision: 0, bright: 20, dim: 20 } }, 1);
    expect(lamp?.radius).toBe(40);
  });

  it("senza scurovisione né luce, o token nascosto, non c'è sorgente", () => {
    expect(sightSourceOf({ x: 0, y: 0, vision: { darkvision: 0, bright: 0, dim: 0 } }, 1)).toBeNull();
    expect(sightSourceOf({ x: 0, y: 0, hidden: true, vision: { darkvision: 60, bright: 0, dim: 0 } }, 1)).toBeNull();
    expect(sightSourceOf({ x: 0, y: 0 }, 1)).toBeNull();
  });
});

describe("convertRuns e hasDarkness", () => {
  it("con la stessa griglia è l'identità", () => {
    expect(convertRuns([2, 1, 4], G, G, W, H)).toEqual([2, 1, 4]);
  });

  it("una cella grossa prende le celle fini il cui centro cade nell'area", () => {
    const fine: FogGeometry = { cellSize: 6, offsetX: 0, offsetY: 0 };
    const coarse: FogGeometry = { cellSize: 20, offsetX: 0, offsetY: 0 };
    // Riga 1 (y 6-12), colonna 1 (x 6-12): il centro (10, 10) cade nella cella grossa (0, 0).
    expect(convertRuns([1, 1, 2], fine, coarse, W, H)).toEqual([0, 0, 1]);
  });

  it("hasDarkness ignora i layer solo in luce intensa", () => {
    expect(hasDarkness(null)).toBe(false);
    expect(hasDarkness({ dim: [], dark: [] })).toBe(false);
    expect(hasDarkness({ dim: [], dark: [0, 0, 1] })).toBe(true);
  });
});
