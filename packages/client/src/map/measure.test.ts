import { arrowShape, extendPath, pathUnits, snapToCellNode } from "./measure";
import { describe, expect, it } from "vitest";
import { CONE_ANGLE_DEG, ShapeSchema, coneContains, shapeCells } from "@lanterna/shared";
import { difficultMovement, difficultNote } from "./measure";
import { cellRects, directionDeg, ephemeralAlpha, measureLabel, measureShape, outlinePolygon } from "./measure";

const scale = { unitsPerCell: 5, unitLabel: "piedi" };
const CELL = 70;

describe("misure e segnalazioni", () => {
  it("produce forme valide per il protocollo", () => {
    const a = { x: 105, y: 105 };
    const b = { x: 455, y: 105 };
    for (const tool of ["ruler", "circle", "cone", "line", "arrow", "ping"] as const) {
      const s = measureShape(tool, a, b, CELL);
      expect(s, tool).not.toBeNull();
      expect(ShapeSchema.safeParse(s).success, tool).toBe(true);
    }
    expect(measureShape("circle", a, a, CELL)).toBeNull();
    expect(measureShape("ping", a, a, CELL)).toEqual({ kind: "ping", x: 105, y: 105 });
  });

  it("il cono 5e usa l'angolo di 53,13 gradi e punta dove si trascina", () => {
    const shape = measureShape("cone", { x: 0, y: 0 }, { x: 0, y: 210 }, CELL)!;
    expect(shape).toMatchObject({ kind: "cone", direction: 90, length: 210 });
    expect("angle" in shape).toBe(false); // il server usa CONE_ANGLE_DEG
    expect(CONE_ANGLE_DEG).toBeCloseTo(53.13, 2);
    // Larghezza del cono alla distanza d: uguale a d (regola 5e).
    if (shape.kind !== "cone") throw new Error("cono atteso");
    const c = { ...shape, x: 500, y: 100 };
    expect(coneContains(c, 500 + 100, 100 + 0)).toBe(false); // sul lato, oltre l'angolo
    expect(coneContains(c, 500 + 10, 100 + 100)).toBe(true);
    expect(coneContains(c, 500 + 50.4, 100 + 100)).toBe(false);
    expect(directionDeg({ x: 0, y: 0 }, { x: -1, y: 0 })).toBe(180);
    expect(directionDeg({ x: 0, y: 0 }, { x: 0, y: -1 })).toBe(270);
  });

  it("scrive le misure nelle unita' di gioco", () => {
    const origin = { x: 70, y: 70 };
    expect(measureLabel(measureShape("circle", origin, { x: 70 + 140, y: 70 }, CELL)!, CELL, scale)).toBe("Raggio 10 piedi");
    expect(measureLabel(measureShape("cone", origin, { x: 70 + 420, y: 70 }, CELL)!, CELL, scale)).toBe("Cono 30 piedi");
    expect(measureLabel(measureShape("line", origin, { x: 70 + 840, y: 70 }, CELL)!, CELL, scale)).toBe("Linea 60 piedi x 5 piedi");
    expect(measureLabel(measureShape("ruler", origin, { x: 70 + 210, y: 70 + 210 }, CELL)!, CELL, scale, "grid")).toBe("15 piedi");
    expect(measureLabel(measureShape("ruler", origin, { x: 70 + 210, y: 70 + 210 }, CELL)!, CELL, scale, "euclidean")).toBe("21,2 piedi");
    expect(measureLabel(measureShape("arrow", origin, { x: 200, y: 200 }, CELL)!, CELL, scale)).toBe("");
  });

  it("disegna i contorni e le celle ricevute senza ricostruire nulla", () => {
    expect(outlinePolygon({ kind: "circle", x: 0, y: 0, radius: 10 })!.length).toBe(128);
    const cone = outlinePolygon({ kind: "cone", x: 0, y: 0, direction: 0, length: 100 })!;
    expect(cone.slice(0, 2)).toEqual([0, 0]);
    expect(outlinePolygon({ kind: "ping", x: 0, y: 0 })).toBeNull();
    const line = outlinePolygon({ kind: "line", x1: 0, y1: 0, x2: 100, y2: 0, width: 20 })!;
    expect(line.map((n) => n + 0)).toEqual([0, 10, 100, 10, 100, -10, 0, -10]);
    // Le celle `cells` ritagliate dal server restano celle: nessuna coordinata da dedurre.
    expect(cellRects([1, 2, 3, 4], { cellSize: 70, offsetX: 10, offsetY: 20 })).toEqual([
      { x: 80, y: 160, width: 70, height: 70 },
      { x: 220, y: 300, width: 70, height: 70 }
    ]);
    expect(shapeCells({ kind: "ping", x: 100, y: 100 }, { cellSize: 70, offsetX: 0, offsetY: 0 })).toEqual([1, 1]);
  });

  it("la dissolvenza c'e' solo con il movimento normale", () => {
    expect(ephemeralAlpha(5000, 700, false)).toBe(1);
    expect(ephemeralAlpha(350, 700, false)).toBeCloseTo(0.5);
    expect(ephemeralAlpha(350, 700, true)).toBe(1);
    expect(ephemeralAlpha(0, 700, true)).toBe(0);
    expect(ephemeralAlpha(-5, 700, false)).toBe(0);
  });
});

describe("misure agganciate alla griglia", () => {
  const origin = { x: 0, y: 0 };
  it("il punto di misura cade sul centro o su un angolo di cella, mai sul punto medio di un lato", () => {
    expect(snapToCellNode({ x: 52, y: 49 }, 50, origin)).toEqual({ x: 50, y: 50 }); // vicino a un angolo
    expect(snapToCellNode({ x: 30, y: 22 }, 50, origin)).toEqual({ x: 25, y: 25 }); // vicino al centro
    // Anche un punto sul lato (fra due celle) va su un nodo: un angolo o un centro.
    for (const p of [{ x: 50, y: 25 }, { x: 25, y: 50 }, { x: 49, y: 26 }, { x: 100, y: 77 }]) {
      const n = snapToCellNode(p, 50, origin);
      const onCorner = n.x % 50 === 0 && n.y % 50 === 0;
      const onCenter = n.x % 50 === 25 && n.y % 50 === 25;
      expect(onCorner || onCenter).toBe(true);
    }
  });
  it("la freccia segue le celle: il percorso avanza di cella in cella, anche in diagonale", () => {
    let path = [{ x: 25, y: 25 }];
    path = extendPath(path, { x: 125, y: 125 }, 50); // tre diagonali
    expect(path).toEqual([{ x: 25, y: 25 }, { x: 75, y: 75 }, { x: 125, y: 125 }]);
    expect(pathUnits(path, 50, 5)).toBe(15); // due diagonali = 2 x 1,5 celle, 5 piedi a cella
  });
  it("il costo del percorso: passo di lato 1 cella, diagonale 1,5", () => {
    const side = [{ x: 25, y: 25 }, { x: 75, y: 25 }, { x: 125, y: 25 }];
    expect(pathUnits(side, 50, 5)).toBe(10);
    const diag = [{ x: 25, y: 25 }, { x: 75, y: 75 }];
    expect(pathUnits(diag, 50, 5)).toBe(7.5);
  });
  it("una freccia senza passi non ha forma", () => {
    expect(arrowShape([{ x: 25, y: 25 }])).toBeNull();
  });
});

describe("righello e terreno difficile (M11)", () => {
  const origin = { x: 0, y: 0 };
  it("un passo in una cella difficile costa 2: il righello lo dice", () => {
    // Da (35,35) a (245,35): quattro celle in riga, la seconda (1,0) è difficile.
    const m = difficultMovement({ x: 35, y: 35 }, { x: 245, y: 35 }, 70, origin, [1, 0]);
    expect(m).toEqual({ steps: 3, cost: 4 });
    expect(difficultNote(m.steps, m.cost)).toBe(" · costo 4 (terreno difficile)");
  });

  it("senza terreno difficile sul percorso non c'è nota", () => {
    const m = difficultMovement({ x: 35, y: 35 }, { x: 245, y: 35 }, 70, origin, [9, 9]);
    expect(m.cost).toBe(m.steps);
    expect(difficultNote(m.steps, m.cost)).toBe("");
  });

  it("il passo diagonale conta come uno, anche quando la cella è difficile", () => {
    const m = difficultMovement({ x: 35, y: 35 }, { x: 175, y: 175 }, 70, origin, [1, 1]);
    expect(m).toEqual({ steps: 2, cost: 3 });
  });
});
