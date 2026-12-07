/**
 * Aree d'effetto degli incantesimi sulla mappa (regole 5e 2024): solo la geometria. La forma è effimera come le
 * misure: il server la usa per trovare i token dentro e mandare il tiro salvezza ai proprietari.
 * Forme disponibili: sfera, emanazione e cilindro (cerchio), cono e linea. Cubo e muro non hanno una forma di
 * mappa: restano solo sulla scheda (`castAreaKindOf` torna `null`).
 */
import { unitsToPixels, type Point, type Shape } from "../state/shapes.js";
import type { Scale } from "../state/schema.js";
import type { SpellArea } from "./spells.js";

export type CastAreaKind = "circle" | "cone" | "line";

/** Estensione massima di un'area, in unità di gioco (piedi o metri): oltre è un errore di battitura. */
export const MAX_AREA_UNITS = 1000;

/** Forma di mappa per un'area di incantesimo; `null` se la forma non ha equivalente sulla mappa. */
export function castAreaKindOf(shape: SpellArea["shape"]): CastAreaKind | null {
  switch (shape) {
    case "sphere":
    case "emanation":
    case "cylinder":
      return "circle";
    case "cone":
      return "cone";
    case "line":
      return "line";
    default:
      return null;
  }
}

/**
 * Prima misura numerica di un testo libero come "15 ft", "raggio 20 ft" o "9,5 m". `null` se manca o non è
 * positiva (o è oltre `MAX_AREA_UNITS`).
 */
export function parseAreaSize(text: string): number | null {
  const m = /(\d+(?:[.,]\d+)?)/.exec(text);
  if (!m) return null;
  const n = Number(m[1]!.replace(",", "."));
  return Number.isFinite(n) && n > 0 && n <= MAX_AREA_UNITS ? n : null;
}

/** Direzione in gradi in [0, 360) da `from` verso `to` (0 = +x, 90 = verso il basso, come le misure). */
function directionOf(from: Point, to: Point): number {
  if (from.x === to.x && from.y === to.y) return 0;
  const deg = (Math.atan2(to.y - from.y, to.x - from.x) * 180) / Math.PI;
  return ((deg % 360) + 360) % 360;
}

export interface CastAreaInput {
  /** Punto di origine (cono e linea partono da qui). */
  origin: Point;
  /** Punto mirato (il centro del cerchio; per cono e linea dice la direzione). */
  aim: Point;
  /** Dimensione in unità di gioco (es. 15 per "15 ft"). */
  units: number;
  /** Lato di una cella in pixel di mappa. */
  cellSize: number;
  scale: Pick<Scale, "unitsPerCell">;
}

/**
 * Forma di un'area lanciata: il cerchio è centrato su `aim`; il cono parte da `origin` e punta verso `aim`;
 * la linea parte da `origin`, lunga quanto l'area, con la larghezza di una cella. `null` se i dati non sono validi.
 */
export function castAreaShape(kind: CastAreaKind, input: CastAreaInput): Shape | null {
  const { origin, aim, units, cellSize, scale } = input;
  if (!(cellSize > 0) || !(units > 0) || units > MAX_AREA_UNITS) return null;
  const size = unitsToPixels(units, cellSize, scale);
  switch (kind) {
    case "circle":
      return { kind: "circle", x: aim.x, y: aim.y, radius: size };
    case "cone":
      return { kind: "cone", x: origin.x, y: origin.y, direction: directionOf(origin, aim), length: size };
    case "line": {
      const rad = (directionOf(origin, aim) * Math.PI) / 180;
      return {
        kind: "line",
        x1: origin.x,
        y1: origin.y,
        x2: origin.x + Math.cos(rad) * size,
        y2: origin.y + Math.sin(rad) * size,
        width: cellSize,
      };
    }
  }
}
