import { z } from "zod";
import { IdSchema, LIMITS } from "./limits.js";
import { FogGeometrySchema, normalizeRuns, subtractRuns, unionRuns, type FogGeometry } from "./fog.js";
import { CellRunsSchema, convertRuns, intersectRuns } from "./light.js";

/**
 * Terreno difficile per celle (M11, logica pura). Una cella difficile costa il doppio nel movimento.
 *
 * Chi lo vede: il GM sceglie per LAYER (tutti, solo GM, giocatori scelti). Il giocatore vede solo le celle
 * difficili che cadono nelle celle rivelate (e viste, con la luce) per lui: il terreno non rivela la nebbia.
 */

export const TerrainVisibilitySchema = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("all") }),
  z.strictObject({ kind: z.literal("gm") }),
  z.strictObject({
    kind: z.literal("players"),
    userIds: z
      .array(IdSchema)
      .min(1)
      .max(LIMITS.fogMaxPlayers)
      .refine((ids) => new Set(ids).size === ids.length, "giocatori duplicati"),
  }),
]);
export type TerrainVisibility = z.infer<typeof TerrainVisibilitySchema>;

export const TerrainLayerSchema = z.strictObject({
  sceneId: IdSchema,
  geometry: FogGeometrySchema,
  /** Celle di terreno difficile (terne canoniche nella griglia del layer). */
  runs: CellRunsSchema,
  visibility: TerrainVisibilitySchema,
});
export type TerrainLayer = z.infer<typeof TerrainLayerSchema>;

/** Aggiunge (`add`) o toglie (`remove`) le celle dal terreno difficile. */
export function paintTerrainRuns(runs: readonly number[], cells: readonly number[], mode: "add" | "remove"): number[] {
  return mode === "add" ? unionRuns(runs, cells) : subtractRuns(runs, cells);
}

/** Chi vede il terreno di questo layer? Il GM vede sempre tutto. */
export function terrainSeenBy(visibility: TerrainVisibility, viewer: { userId: string; role: "admin" | "player" }): boolean {
  if (viewer.role === "admin") return true;
  switch (visibility.kind) {
    case "all":
      return true;
    case "gm":
      return false;
    case "players":
      return visibility.userIds.includes(viewer.userId);
  }
}

/**
 * Terreno difficile che un giocatore vede, nella griglia del layer: le celle difficili dentro le celle viste
 * (`visible`, nella griglia `fogGeometry`, terne canoniche). Senza restrizioni di vista, tutto il terreno.
 */
export function terrainVisibleRuns(
  layer: TerrainLayer,
  visible: readonly number[] | null,
  fogGeometry: FogGeometry,
  width: number,
  height: number,
): number[] {
  if (visible === null) return normalizeRuns(layer.runs);
  const seen = convertRuns(visible, fogGeometry, layer.geometry, width, height);
  return intersectRuns(normalizeRuns(layer.runs), seen);
}

/** Costo in celle di un percorso: ogni passo costa 1, o 2 se entra in una cella difficile. */
export function movementCost(path: readonly (readonly [number, number])[], difficult: readonly number[]): number {
  let cost = 0;
  for (let i = 1; i < path.length; i++) {
    const [c, r] = path[i]!;
    cost += cellIn(difficult, c, r) ? 2 : 1;
  }
  return cost;
}

function cellIn(runs: readonly number[], c: number, r: number): boolean {
  for (let i = 0; i < runs.length; i += 3) {
    if (runs[i] !== r) continue;
    if (c >= runs[i + 1]! && c < runs[i + 2]!) return true;
  }
  return false;
}

