import { blocksSight, type Wall } from "./walls.js";

/**
 * Movimento in combattimento (regole della casa): ogni passo in linea o di lato costa una cella, la diagonale una
 * cella e mezza, e le celle di terreno difficile costano il doppio. Un passo non può attraversare un muro (né una
 * porta chiusa). Il costo è quello del percorso più breve fra due celle, non la distanza in linea d'aria.
 * Logica pura: il riduttore la usa per dire no ai movimenti oltre la velocità.
 */

export const DIAGONAL_COST = 1.5;
export const DIFFICULT_MULTIPLIER = 2;

/** Griglia della scena: lato della cella e origine (come `SceneSchema.grid`). */
export interface MoveGrid {
  cellSize: number;
  offsetX: number;
  offsetY: number;
}

/** Celle della scena: (colonna, riga) con l'origine della griglia; `width`/`height` in pixel di mappa. */
export interface MoveScene {
  grid: MoveGrid;
  width: number;
  height: number;
}

/** Cella che contiene il punto (in pixel di mappa). */
export function cellAt(x: number, y: number, grid: MoveGrid): { c: number; r: number } {
  return { c: Math.floor((x - grid.offsetX) / grid.cellSize), r: Math.floor((y - grid.offsetY) / grid.cellSize) };
}

/** Centro della cella, in pixel di mappa. */
function centerOf(c: number, r: number, grid: MoveGrid): { x: number; y: number } {
  return { x: grid.offsetX + (c + 0.5) * grid.cellSize, y: grid.offsetY + (r + 0.5) * grid.cellSize };
}

/** Il segmento a-b incrocia c-d? (incluso il tocco: un muro che sfiora il passo lo blocca). */
export function segmentsCross(a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number }, d: { x: number; y: number }): boolean {
  const cross = (p: { x: number; y: number }, q: { x: number; y: number }, r: { x: number; y: number }) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
  const d1 = cross(c, d, a);
  const d2 = cross(c, d, b);
  const d3 = cross(a, b, c);
  const d4 = cross(a, b, d);
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
  const onSeg = (p: { x: number; y: number }, q: { x: number; y: number }, r: { x: number; y: number }) =>
    Math.min(p.x, q.x) <= r.x && r.x <= Math.max(p.x, q.x) && Math.min(p.y, q.y) <= r.y && r.y <= Math.max(p.y, q.y);
  if (d1 === 0 && onSeg(c, d, a)) return true;
  if (d2 === 0 && onSeg(c, d, b)) return true;
  if (d3 === 0 && onSeg(a, b, c)) return true;
  if (d4 === 0 && onSeg(a, b, d)) return true;
  return false;
}

/**
 * Costo del percorso più breve da `from` a `to` (pixel di mappa), in celle; `null` se non c'è un percorso
 * (muri o fuori mappa). `difficult` sono le celle di terreno difficile, come coppie (colonna, riga) piatte.
 */
export function movementCost(
  from: { x: number; y: number },
  to: { x: number; y: number },
  scene: MoveScene,
  walls: readonly Wall[],
  difficult: readonly number[] = [],
): number | null {
  const grid = scene.grid;
  if (!(grid.cellSize > 0)) return null;
  // La destinazione deve stare sulla mappa (il riduttore lo verifica comunque, ma il percorso non esce mai dal bordo).
  if (to.x < 0 || to.y < 0 || to.x > scene.width || to.y > scene.height) return null;
  // Il percorso resta sulla mappa: niente giri "fuori" dal bordo attorno a un muro.
  const cols = Math.max(1, Math.ceil(scene.width / grid.cellSize));
  const rows = Math.max(1, Math.ceil(scene.height / grid.cellSize));
  const clampC = (c: number) => Math.min(cols - 1, Math.max(0, c));
  const clampR = (r: number) => Math.min(rows - 1, Math.max(0, r));
  const start = { c: clampC(cellAt(from.x, from.y, grid).c), r: clampR(cellAt(from.x, from.y, grid).r) };
  const goal = { c: clampC(cellAt(to.x, to.y, grid).c), r: clampR(cellAt(to.x, to.y, grid).r) };
  if (start.c === goal.c && start.r === goal.r) return 0;
  const inside = (c: number, r: number) => c >= 0 && r >= 0 && c < cols && r < rows;

  const hard = walls.filter(blocksSight).map((w) => ({ a: { x: w.x1, y: w.y1 }, b: { x: w.x2, y: w.y2 } }));
  const costly = new Set<number>();
  for (let i = 0; i + 1 < difficult.length; i += 2) costly.add(difficult[i]! * 1000003 + difficult[i + 1]!);
  const key = (c: number, r: number) => c * 1000003 + r;
  const blocked = (c1: number, r1: number, c2: number, r2: number) => {
    const a = centerOf(c1, r1, grid);
    const b = centerOf(c2, r2, grid);
    return hard.some((w) => segmentsCross(a, b, w.a, w.b));
  };

  // Dijkstra con coda a priorità semplice (ordinata per costo; la scena è piccola).
  const dist = new Map<number, number>([[key(start.c, start.r), 0]]);
  const open: { c: number; r: number; d: number }[] = [{ c: start.c, r: start.r, d: 0 }];
  while (open.length > 0) {
    let best = 0;
    for (let i = 1; i < open.length; i++) if (open[i]!.d < open[best]!.d) best = i;
    const cur = open[best]!;
    open.splice(best, 1);
    if (cur.c === goal.c && cur.r === goal.r) return cur.d;
    if (cur.d > (dist.get(key(cur.c, cur.r)) ?? Infinity)) continue;
    for (let dc = -1; dc <= 1; dc++) {
      for (let dr = -1; dr <= 1; dr++) {
        if (dc === 0 && dr === 0) continue;
        const c = cur.c + dc;
        const r = cur.r + dr;
        if (!inside(c, r) || blocked(cur.c, cur.r, c, r)) continue;
        const diagonal = dc !== 0 && dr !== 0;
        const step = (diagonal ? DIAGONAL_COST : 1) * (costly.has(key(c, r)) ? DIFFICULT_MULTIPLIER : 1);
        const d = cur.d + step;
        if (d < (dist.get(key(c, r)) ?? Infinity)) {
          dist.set(key(c, r), d);
          open.push({ c, r, d });
        }
      }
    }
  }
  return null;
}
