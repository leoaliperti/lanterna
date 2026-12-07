import { describe, expect, it } from "vitest";
import { castAreaKindOf, castAreaShape, parseAreaSize, MAX_AREA_UNITS } from "./spellAreas";
import { shapeContainsPoint } from "../state/shapes";

const scale = { unitsPerCell: 5 };

describe("forme d'area degli incantesimi", () => {
  it("sfera, emanazione e cilindro diventano cerchi; cubo e muro non hanno forma di mappa", () => {
    expect(castAreaKindOf("sphere")).toBe("circle");
    expect(castAreaKindOf("emanation")).toBe("circle");
    expect(castAreaKindOf("cylinder")).toBe("circle");
    expect(castAreaKindOf("cone")).toBe("cone");
    expect(castAreaKindOf("line")).toBe("line");
    expect(castAreaKindOf("cube")).toBeNull();
    expect(castAreaKindOf("wall")).toBeNull();
    expect(castAreaKindOf("none")).toBeNull();
  });

  it("legge la prima misura del testo libero e rifiuta il resto", () => {
    expect(parseAreaSize("15 ft")).toBe(15);
    expect(parseAreaSize("raggio 20 ft")).toBe(20);
    expect(parseAreaSize("9,5 m")).toBe(9.5);
    expect(parseAreaSize("")).toBeNull();
    expect(parseAreaSize("zero ft")).toBeNull();
    expect(parseAreaSize("0 ft")).toBeNull();
    expect(parseAreaSize(`${MAX_AREA_UNITS + 1} ft`)).toBeNull();
  });

  it("il cerchio e centrato sul punto mirato, con raggio in pixel", () => {
    const s = castAreaShape("circle", { origin: { x: 0, y: 0 }, aim: { x: 300, y: 200 }, units: 10, cellSize: 50, scale });
    expect(s).toEqual({ kind: "circle", x: 300, y: 200, radius: 100 });
  });

  it("il cono parte dall'origine e punta verso il mirino (lunghezza in pixel)", () => {
    const s = castAreaShape("cone", { origin: { x: 100, y: 100 }, aim: { x: 200, y: 100 }, units: 15, cellSize: 50, scale });
    expect(s).toEqual({ kind: "cone", x: 100, y: 100, direction: 0, length: 150 });
    const down = castAreaShape("cone", { origin: { x: 100, y: 100 }, aim: { x: 100, y: 200 }, units: 5, cellSize: 50, scale });
    expect(down).toMatchObject({ kind: "cone", direction: 90, length: 50 });
  });

  it("la linea parte dall'origine, e' lunga quanto l'area e larga una cella", () => {
    const s = castAreaShape("line", { origin: { x: 0, y: 0 }, aim: { x: 0, y: 10 }, units: 20, cellSize: 50, scale });
    expect(s?.kind).toBe("line");
    if (s?.kind !== "line") throw new Error("atteso una linea");
    expect(s.x1).toBe(0);
    expect(s.y1).toBe(0);
    expect(s.x2).toBeCloseTo(0, 6);
    expect(s.y2).toBeCloseTo(200, 6);
    expect(s.width).toBe(50);
  });

  it("dati non validi danno null (nessuna forma)", () => {
    const base = { origin: { x: 0, y: 0 }, aim: { x: 1, y: 1 }, units: 10, cellSize: 50, scale };
    expect(castAreaShape("circle", { ...base, units: 0 })).toBeNull();
    expect(castAreaShape("circle", { ...base, units: MAX_AREA_UNITS + 1 })).toBeNull();
    expect(castAreaShape("circle", { ...base, cellSize: 0 })).toBeNull();
  });

  it("i token dentro la forma sono quelli con il centro dentro (cerchio, cono, linea)", () => {
    const circle = castAreaShape("circle", { origin: { x: 0, y: 0 }, aim: { x: 300, y: 300 }, units: 10, cellSize: 50, scale })!;
    expect(shapeContainsPoint(circle, 300, 300)).toBe(true);
    expect(shapeContainsPoint(circle, 300 + 99, 300)).toBe(true);
    expect(shapeContainsPoint(circle, 300 + 150, 300)).toBe(false);
    const cone = castAreaShape("cone", { origin: { x: 0, y: 0 }, aim: { x: 100, y: 0 }, units: 10, cellSize: 50, scale })!;
    expect(shapeContainsPoint(cone, 50, 0)).toBe(true);
    expect(shapeContainsPoint(cone, 50, 200)).toBe(false);
    expect(shapeContainsPoint({ kind: "ping", x: 0, y: 0 }, 0, 0)).toBe(false);
  });
});
