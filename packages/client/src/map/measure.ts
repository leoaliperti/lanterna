import { ARROW_PATH_MAX, CONE_ANGLE_DEG, arrowPoints, type Shape, type ShownShape } from "@lanterna/shared";
import { distanceInUnits, formatDistance } from "./geometry";
import type { GameScale, Point, RulerMode } from "./types";

/**
 * Strumenti di misura e di segnalazione: da due punti di trascinamento alla forma da mostrare. Logica pura,
 * senza DOM ne' PixiJS. Il cono e' quello 5e (53,13 gradi: l'ampiezza alla distanza d vale d).
 */

export type MeasureTool = "ruler" | "circle" | "cone" | "line" | "arrow" | "ping";
export const MEASURE_TOOLS: readonly MeasureTool[] = ["ruler", "circle", "cone", "line", "arrow", "ping"];

export function isMeasureTool(tool: string): tool is MeasureTool {
  return (MEASURE_TOOLS as readonly string[]).includes(tool);
}

/** Lunghezza minima (pixel di mappa) sotto cui una forma trascinata non ha senso. */
const MIN_LENGTH = 2;

export const MEASURE_LABELS: Record<MeasureTool, string> = {
  ruler: "Righello",
  circle: "Cerchio",
  cone: "Cono",
  line: "Linea",
  arrow: "Freccia di intenzione",
  ping: "Segnalazione"
};

/** Angolo in gradi (0 = +x, 90 = verso il basso) normalizzato in [0, 360). */
export function directionDeg(a: Point, b: Point): number {
  const deg = (Math.atan2(b.y - a.y, b.x - a.x) * 180) / Math.PI;
  return Math.round((((deg % 360) + 360) % 360) * 100) / 100;
}

/** Forma di `tool` per un trascinamento da `a` a `b`; `null` se troppo corta (il ping non ha lunghezza). */
export function measureShape(tool: MeasureTool, a: Point, b: Point, cellSize: number): Shape | null {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (tool === "ping") return { kind: "ping", x: a.x, y: a.y };
  if (len < MIN_LENGTH) return null;
  switch (tool) {
    case "ruler":
      return { kind: "ruler", points: [a, b] };
    case "circle":
      return { kind: "circle", x: a.x, y: a.y, radius: len };
    case "cone":
      return { kind: "cone", x: a.x, y: a.y, direction: directionDeg(a, b), length: len };
    case "line":
      // Striscia larga una cella: la larghezza tipica di una linea (es. 5 ft x 60 ft).
      return { kind: "line", x1: a.x, y1: a.y, x2: b.x, y2: b.y, width: Math.max(1, cellSize) };
    case "arrow":
      return { kind: "arrow", x1: a.x, y1: a.y, x2: b.x, y2: b.y };
  }
}

/* ---------- reticolo: punti agganciati alle celle ---------- */

/**
 * Punto del reticolo di misura: il centro o un angolo di una cella (mai il punto medio di un lato).
 * Cerchi, coni e linee iniziano e finiscono qui.
 */
export function snapToCellNode(p: Point, cell: number, origin: Point): Point {
  const u = (p.x - origin.x) / cell;
  const v = (p.y - origin.y) / cell;
  const corner = { x: Math.round(u), y: Math.round(v) };
  const center = { x: Math.floor(u) + 0.5, y: Math.floor(v) + 0.5 };
  const d = (c: Point) => (c.x - u) ** 2 + (c.y - v) ** 2;
  const best = d(corner) <= d(center) ? corner : center;
  return { x: origin.x + best.x * cell, y: origin.y + best.y * cell };
}

/** Centro della cella che contiene il punto (la freccia segue le celle). */
export function cellCenterOf(p: Point, cell: number, origin: Point): Point {
  return {
    x: origin.x + (Math.floor((p.x - origin.x) / cell) + 0.5) * cell,
    y: origin.y + (Math.floor((p.y - origin.y) / cell) + 0.5) * cell
  };
}

/**
 * Prolunga il percorso di centri di cella fino a `to` (anch'esso centro di cella), passo dopo passo in
 * orizzontale, verticale o diagonale: una freccia lenta e una veloce danno lo stesso percorso.
 */
export function extendPath(path: readonly Point[], to: Point, cell: number): Point[] {
  const out = [...path];
  let cur = out[out.length - 1];
  if (!cur) return [to];
  while (out.length < ARROW_PATH_MAX && (Math.abs(to.x - cur.x) > 1e-6 || Math.abs(to.y - cur.y) > 1e-6)) {
    const sx = Math.sign(Math.round((to.x - cur.x) / cell));
    const sy = Math.sign(Math.round((to.y - cur.y) / cell));
    cur = { x: cur.x + sx * cell, y: cur.y + sy * cell };
    out.push(cur);
  }
  return out;
}

/** Freccia lungo un percorso (`null` se il percorso non ha ancora un passo). */
export function arrowShape(path: readonly Point[]): Shape | null {
  const a = path[0];
  const b = path[path.length - 1];
  if (!a || !b || path.length < 2) return null;
  return { kind: "arrow", x1: a.x, y1: a.y, x2: b.x, y2: b.y, path: [...path] };
}

/**
 * Lunghezza di un percorso di celle in unita' di gioco: un passo in linea o di lato vale una cella, in diagonale
 * una cella e mezza (regola della casa per le diagonali).
 */
export function pathUnits(path: readonly Point[], cell: number, unitsPerCell: number): number {
  let cells = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const dx = Math.round(Math.abs(path[i + 1]!.x - path[i]!.x) / cell);
    const dy = Math.round(Math.abs(path[i + 1]!.y - path[i]!.y) / cell);
    if (dx === 0 && dy === 0) continue;
    cells += dx > 0 && dy > 0 ? 1.5 : 1;
  }
  return cells * unitsPerCell;
}

/** Testo della misura nelle unita' di gioco della scena (es. "Cono 30 piedi"). Vuoto per il ping. */
export function measureLabel(shape: Shape, cellSize: number, scale: GameScale, rulerMode: RulerMode = "euclidean"): string {
  const unit = scale.unitLabel;
  const units = (px: number) => formatDistance((px / cellSize) * scale.unitsPerCell, unit);
  switch (shape.kind) {
    case "arrow":
      return shape.path ? `Percorso ${formatDistance(pathUnits(arrowPoints(shape), cellSize, scale.unitsPerCell), unit)}` : "";
    case "ruler": {
      let total = 0;
      for (let i = 0; i < shape.points.length - 1; i++) total += distanceInUnits(shape.points[i]!, shape.points[i + 1]!, cellSize, scale, rulerMode);
      return formatDistance(total, unit);
    }
    case "circle":
      return `Raggio ${units(shape.radius)}`;
    case "cone":
      return `Cono ${units(shape.length)}`;
    case "line":
      return `Linea ${units(Math.hypot(shape.x2 - shape.x1, shape.y2 - shape.y1))} x ${units(shape.width)}`;
    default:
      return "";
  }
}

/** Contorno di cerchio, cono e linea come poligono piatto `x, y, ...` (per disegnarlo). */
export function outlinePolygon(shape: Shape, arcSteps = 32): number[] | null {
  if (shape.kind === "circle") {
    const pts: number[] = [];
    for (let i = 0; i < arcSteps * 2; i++) {
      const t = (i / (arcSteps * 2)) * Math.PI * 2;
      pts.push(shape.x + Math.cos(t) * shape.radius, shape.y + Math.sin(t) * shape.radius);
    }
    return pts;
  }
  if (shape.kind === "cone") {
    const half = ((shape.angle ?? CONE_ANGLE_DEG) * Math.PI) / 180 / 2;
    const dir = (shape.direction * Math.PI) / 180;
    const pts = [shape.x, shape.y];
    for (let i = 0; i <= arcSteps; i++) {
      const t = dir - half + (2 * half * i) / arcSteps;
      pts.push(shape.x + Math.cos(t) * shape.length, shape.y + Math.sin(t) * shape.length);
    }
    return pts;
  }
  if (shape.kind === "line") {
    const dx = shape.x2 - shape.x1;
    const dy = shape.y2 - shape.y1;
    const len = Math.hypot(dx, dy) || 1;
    const nx = (-dy / len) * (shape.width / 2);
    const ny = (dx / len) * (shape.width / 2);
    return [shape.x1 + nx, shape.y1 + ny, shape.x2 + nx, shape.y2 + ny, shape.x2 - nx, shape.y2 - ny, shape.x1 - nx, shape.y1 - ny];
  }
  return null;
}

export interface CellRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Celle `col, riga, ...` della griglia della nebbia come rettangoli in pixel di mappa. */
export function cellRects(cells: readonly number[], g: { cellSize: number; offsetX: number; offsetY: number }): CellRect[] {
  const out: CellRect[] = [];
  for (let i = 0; i + 1 < cells.length; i += 2) {
    out.push({ x: g.offsetX + cells[i]! * g.cellSize, y: g.offsetY + cells[i + 1]! * g.cellSize, width: g.cellSize, height: g.cellSize });
  }
  return out;
}

/** Forma ricevuta dal server: o una forma intera o le sole celle rivelate. */
export type ReceivedShape = ShownShape;

/** Opacita' di una forma effimera: piena, poi dissolvenza negli ultimi `fadeMs`. Con movimento ridotto niente dissolvenza. */
export function ephemeralAlpha(remainingMs: number, fadeMs: number, reducedMotion: boolean): number {
  if (remainingMs <= 0) return 0;
  if (reducedMotion || fadeMs <= 0) return 1;
  return Math.min(1, remainingMs / fadeMs);
}

/**
 * Costo di movimento di un righello sul terreno difficile (M11): il percorso va da centro a centro di cella
 * (stessi passi del freccia), ogni passo costa 1 e ogni passo in una cella difficile costa 2. `difficult` sono le
 * coppie (colonna, riga) della scena; `origin` è l'angolo della griglia.
 */
export function difficultMovement(
  a: Point,
  b: Point,
  cell: number,
  origin: Point,
  difficult: readonly number[],
): { steps: number; cost: number } {
  if (!(cell > 0)) return { steps: 0, cost: 0 };
  const costly = new Set<number>();
  for (let i = 0; i + 1 < difficult.length; i += 2) costly.add(difficult[i]! * 1000003 + difficult[i + 1]!);
  const path = extendPath([a], b, cell);
  let cost = 0;
  for (let i = 1; i < path.length; i++) {
    const p = path[i]!;
    const col = Math.floor((p.x - origin.x) / cell);
    const row = Math.floor((p.y - origin.y) / cell);
    cost += costly.has(col * 1000003 + row) ? 2 : 1;
  }
  return { steps: path.length - 1, cost };
}

/** Nota da aggiungere al testo del righello quando il percorso attraversa terreno difficile; vuota altrimenti. */
export function difficultNote(steps: number, cost: number): string {
  return cost === steps ? "" : ` · costo ${cost} (terreno difficile)`;
}
