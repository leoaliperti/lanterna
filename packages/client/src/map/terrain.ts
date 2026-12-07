import { TERRAIN_CHUNK_CELLS, type Command, type FogShape } from "@lanterna/shared";
import type { GridConfig } from "./types";

/**
 * Terreno difficile: il GM lo dipinge con gli stessi pennelli della nebbia (rettangolo, cerchio, poligono). Una cella
 * è nel terreno se il suo centro cade dentro la forma. Il server riceve l'elenco completo (coppie colonna, riga).
 */

/** Celle della griglia della scena (coppie piatte colonna, riga) i cui centri stanno dentro la forma. */
export function cellsOfShape(shape: FogShape, grid: Pick<GridConfig, "cellSize" | "offsetX" | "offsetY">, width: number, height: number): number[] {
  const cell = grid.cellSize;
  if (!(cell > 0)) return [];
  const cols = Math.max(1, Math.ceil(width / cell));
  const rows = Math.max(1, Math.ceil(height / cell));
  const bbox = boundsOf(shape);
  const c0 = Math.max(0, Math.floor((bbox.minX - grid.offsetX) / cell));
  const c1 = Math.min(cols - 1, Math.floor((bbox.maxX - grid.offsetX) / cell));
  const r0 = Math.max(0, Math.floor((bbox.minY - grid.offsetY) / cell));
  const r1 = Math.min(rows - 1, Math.floor((bbox.maxY - grid.offsetY) / cell));
  const out: number[] = [];
  for (let r = r0; r <= r1; r++) {
    for (let c = c0; c <= c1; c++) {
      const x = grid.offsetX + (c + 0.5) * cell;
      const y = grid.offsetY + (r + 0.5) * cell;
      if (inside(shape, x, y)) out.push(c, r);
    }
  }
  return out;
}

/** Unione (dipingi) o differenza (togli) di due elenchi di celle; l'ordine è canonico (per riga, poi colonna). */
export function mergeTerrain(current: readonly number[], cells: readonly number[], paint: boolean): number[] {
  const key = (c: number, r: number) => `${c},${r}`;
  const set = new Map<string, [number, number]>();
  for (let i = 0; i + 1 < current.length; i += 2) set.set(key(current[i]!, current[i + 1]!), [current[i]!, current[i + 1]!]);
  for (let i = 0; i + 1 < cells.length; i += 2) {
    const k = key(cells[i]!, cells[i + 1]!);
    if (paint) set.set(k, [cells[i]!, cells[i + 1]!]);
    else set.delete(k);
  }
  return [...set.values()].sort((a, b) => a[1] - b[1] || a[0] - b[0]).flat();
}

function boundsOf(shape: FogShape): { minX: number; minY: number; maxX: number; maxY: number } {
  switch (shape.kind) {
    case "rect":
      return { minX: shape.x, minY: shape.y, maxX: shape.x + shape.width, maxY: shape.y + shape.height };
    case "circle":
      return { minX: shape.x - shape.radius, minY: shape.y - shape.radius, maxX: shape.x + shape.radius, maxY: shape.y + shape.radius };
    case "polygon": {
      const xs = shape.points.filter((_, i) => i % 2 === 0);
      const ys = shape.points.filter((_, i) => i % 2 === 1);
      return { minX: Math.min(...xs), minY: Math.min(...ys), maxX: Math.max(...xs), maxY: Math.max(...ys) };
    }
    // Il pennello "celle" è sulla griglia della nebbia: per il terreno non c'è un'area (vuota).
    case "cells":
      return { minX: 0, minY: 0, maxX: -1, maxY: -1 };
  }
}

function inside(shape: FogShape, x: number, y: number): boolean {
  switch (shape.kind) {
    case "rect":
      return x >= shape.x && x <= shape.x + shape.width && y >= shape.y && y <= shape.y + shape.height;
    case "circle":
      return (x - shape.x) ** 2 + (y - shape.y) ** 2 <= shape.radius ** 2;
    case "polygon": {
      // Regola del raggio: quante volte una semiretta orizzontale attraversa i lati.
      const p = shape.points;
      let hit = false;
      for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) {
        const xi = p[i]!;
        const yi = p[i + 1]!;
        const xj = p[j]!;
        const yj = p[j + 1]!;
        if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) hit = !hit;
      }
      return hit;
    }
    case "cells":
      return false;
  }
}

/** Comandi `terrain.paint` per un elenco di celle, a blocchi che restano sotto il limite del messaggio. */
export function terrainCommands(sceneId: string, cells: readonly number[], paint: boolean): Command[] {
  const out: Command[] = [];
  const step = TERRAIN_CHUNK_CELLS * 2;
  for (let i = 0; i < cells.length; i += step) out.push({ type: "terrain.paint", sceneId, paint, cells: cells.slice(i, i + step) });
  return out;
}
