import { z } from "zod";
import { IdSchema, LIMITS } from "./limits.js";
import {
  FOG_CELL_MAX,
  FOG_CELL_MIN,
  FogGeometrySchema,
  isCanonicalRuns,
  normalizeRuns,
  rasterizeShape,
  sceneCellRange,
  subtractRuns,
  unionRuns,
  type FogGeometry,
  type FogMask,
} from "./fog.js";

/**
 * Luce e buio per area (M11, logica pura).
 *
 * Il GM dipinge sulla mappa tre livelli di luce: intensa (il default: tutto ciò che non è altrove),
 * penombra (`dim`) e buio (`dark`). Le aree sono terne di celle come la nebbia (vedi fog.ts), in una
 * griglia propria copiata dalla scena. Penombra e buio sono disgiunte.
 *
 * Regola per il giocatore (applicata sul server): in penombra e al buio vede solo ciò che è entro
 * la scurovisione dei SUOI token (raggio in piedi) o entro la luce emessa da un suo token
 * (`bright + dim`). Senza scurovisione e senza luce, l'area è nera. Il risultato si interseca con la nebbia:
 * una cella è vista solo se è rivelata E illuminata per lui.
 */

export const LightLevelSchema = z.enum(["bright", "dim", "dark"]);
export type LightLevel = z.infer<typeof LightLevelSchema>;

const cellIndex = z.number().int().min(FOG_CELL_MIN).max(FOG_CELL_MAX + 1);

/** Terne canoniche `[riga, colonnaIniziale, colonnaFinale)` (come le maschere della nebbia). */
export const CellRunsSchema = z
  .array(cellIndex)
  .max(LIMITS.fogMaxRuns * 3)
  .refine(isCanonicalRuns, { message: "terne non canoniche" });

/** Numero di celle coperte dalle terne (somma delle lunghezze). */
export function cellCount(runs: readonly number[]): number {
  let n = 0;
  for (let i = 0; i < runs.length; i += 3) n += runs[i + 2]! - runs[i + 1]!;
  return n;
}

export const LightLayerSchema = z
  .strictObject({
    sceneId: IdSchema,
    geometry: FogGeometrySchema,
    /** Celle in penombra. */
    dim: CellRunsSchema,
    /** Celle al buio. */
    dark: CellRunsSchema,
  })
  .refine((l) => cellCount(subtractRuns(l.dim, l.dark)) === cellCount(l.dim), {
    message: "penombra e buio si sovrappongono",
  });
export type LightLayer = z.infer<typeof LightLayerSchema>;

/** Stesso riferimento di griglia (lato, offset): le terne si leggono allo stesso modo. */
export function sameGeometry(a: FogGeometry, b: FogGeometry): boolean {
  return a.cellSize === b.cellSize && a.offsetX === b.offsetX && a.offsetY === b.offsetY;
}

/** Intersezione di due insiemi di celle (terne canoniche). */
export function intersectRuns(a: readonly number[], b: readonly number[]): number[] {
  return subtractRuns(a, subtractRuns(a, b));
}

/**
 * Porta le terne da una griglia all'altra. Una cella della griglia di arrivo appartiene al risultato se
 * il suo CENTRO cade in una cella di partenza (stessa regola delle forme). Con griglie uguali è l'identità.
 */
export function convertRuns(runs: readonly number[], from: FogGeometry, to: FogGeometry, width: number, height: number): number[] {
  if (sameGeometry(from, to)) return normalizeRuns(runs);
  const out: number[] = [];
  for (let i = 0; i < runs.length; i += 3) {
    const r = runs[i]!;
    const x0 = from.offsetX + runs[i + 1]! * from.cellSize;
    const x1 = from.offsetX + runs[i + 2]! * from.cellSize;
    const y0 = from.offsetY + r * from.cellSize;
    out.push(
      ...rasterizeShape({ kind: "rect", x: x0, y: y0, width: x1 - x0, height: from.cellSize }, to, width, height),
    );
  }
  return normalizeRuns(out);
}

/**
 * Applica un pennello di luce (celle già rasterizzate) a penombra/buio: il livello scelto vince sugli altri,
 * `bright` toglie la cella da entrambi. Restituisce le due liste canoniche.
 */
export function paintLightRuns(
  dim: readonly number[],
  dark: readonly number[],
  cells: readonly number[],
  level: LightLevel,
): { dim: number[]; dark: number[] } {
  if (level === "bright") return { dim: subtractRuns(dim, cells), dark: subtractRuns(dark, cells) };
  if (level === "dim") return { dim: unionRuns(dim, cells), dark: subtractRuns(dark, cells) };
  return { dim: subtractRuns(dim, cells), dark: unionRuns(dark, cells) };
}

/** Celle in penombra o al buio, nella griglia della nebbia (`g`). */
export function darknessRuns(layer: LightLayer, g: FogGeometry, width: number, height: number): number[] {
  return convertRuns(unionRuns(layer.dim, layer.dark), layer.geometry, g, width, height);
}

/** Sorgente di vista per il giocatore: centro e raggio in pixel della mappa (0 = nessuna). */
export interface SightSource {
  x: number;
  y: number;
  radius: number;
}

/**
 * Raggio (pixel) con cui un token di un giocatore vede al buio e illumina attorno a sé: il maggiore tra
 * scurovisione e luce emessa (`bright + dim`), in unità di gioco convertite con `pxPerUnit`.
 */
export function sightSourceOf(
  token: { x: number; y: number; hidden?: boolean; vision?: { darkvision: number; bright: number; dim: number } | null },
  pxPerUnit: number,
): SightSource | null {
  const v = token.vision;
  if (!v || token.hidden) return null;
  const radius = Math.max(v.darkvision, v.bright + v.dim) * pxPerUnit;
  return radius > 0 ? { x: token.x, y: token.y, radius } : null;
}

/**
 * Celle VISTE in una scena (nella griglia `g`, terne canoniche): tutte quelle non in penombra o buio,
 * più i cerchi delle sorgenti (scurovisione / luce propria) anche dentro penombra e buio.
 */
export function visibleCellRuns(
  g: FogGeometry,
  width: number,
  height: number,
  darkness: readonly number[],
  sources: readonly SightSource[],
): number[] {
  const [c0, r0, c1, r1] = sceneCellRange(g, width, height);
  const universe: number[] = [];
  for (let r = r0; r < r1; r++) universe.push(r, c0, c1);
  let visible = subtractRuns(universe, darkness);
  for (const s of sources) {
    if (!(s.radius > 0)) continue;
    visible = unionRuns(visible, rasterizeShape({ kind: "circle", x: s.x, y: s.y, radius: s.radius }, g, width, height));
  }
  return visible;
}

/**
 * Maschera effettiva di un giocatore: la sua maschera (`mask`, in griglia `g`) limitata alle celle viste.
 * Il risultato è in forma `covered` con le sole celle rivelate E viste; nessuna cella coperta diventa vista.
 */
export function lightedMask(mask: FogMask, g: FogGeometry, width: number, height: number, visible: readonly number[]): FogMask {
  const [c0, r0, c1, r1] = sceneCellRange(g, width, height);
  const universe: number[] = [];
  for (let r = r0; r < r1; r++) universe.push(r, c0, c1);
  const revealed = mask.base === "covered" ? normalizeRuns(mask.runs) : subtractRuns(universe, mask.runs);
  return { base: "covered", runs: intersectRuns(revealed, visible) };
}

/** Il giocatore è dentro alla penombra o al buio di questo layer? (nessuna area = tutta in luce intensa). */
export function hasDarkness(layer: Pick<LightLayer, "dim" | "dark"> | null | undefined): boolean {
  return !!layer && (layer.dim.length > 0 || layer.dark.length > 0);
}
