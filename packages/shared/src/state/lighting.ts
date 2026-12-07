import type { Actor, Scene, Token } from "./schema.js";
import { hasDarkness, lightedMask, darknessRuns, visibleCellRuns, sightSourceOf, type LightLayer, type SightSource } from "./light.js";
import { FogGeometry, cellCol, cellRow, isCellRevealed, maskFor, normalizeRuns, sceneCellRange, subtractRuns, type Fog, type FogMask } from "./fog.js";

/**
 * Luce per area e buio sulla vista di un giocatore (M11), sopra la nebbia.
 *
 * Il server usa `lightedFog` per ogni proiezione destinata a un giocatore: la nebbia che gli arriva ha come
 * sua maschera "rivelata E vista" (vedi `light.ts`). Una cella al buio (o in penombra) non è vista a meno
 * che non sia dentro la scurovisione o la luce di un suo token. Il risultato è una `Fog` con solo la maschera
 * del giocatore (`everyone`), così i filtri esistenti (token, muri, oggetti, combattimento, tessere) restano
 * invariati e usano la stessa regola. Per il GM la nebbia non cambia.
 */

/** Sorgenti di vista di un giocatore nella scena: i suoi token (non nascosti) con vista o luce. */
export function sightSourcesFor(tokens: readonly Token[], scene: Pick<Scene, "id" | "grid" | "scale">, viewer: Actor): SightSource[] {
  const pxPerUnit = scene.grid.cellSize / scene.scale.unitsPerCell;
  const out: SightSource[] = [];
  for (const t of tokens) {
    if (t.sceneId !== scene.id || t.ownerUserId !== viewer.userId) continue;
    const s = sightSourceOf(t, pxPerUnit);
    if (s) out.push(s);
  }
  return out;
}

/**
 * Nebbia da mostrare a `viewer`: per il GM è `fog` com'è; per un giocatore, con luce in penombra o buio nella
 * scena, la sua maschera diventa "rivelata E vista". Senza luce (o senza buio) è `fog` com'è.
 */
export function lightedFog(
  fog: Fog,
  light: LightLayer | null,
  scene: Pick<Scene, "id" | "width" | "height" | "grid" | "scale">,
  tokens: readonly Token[],
  viewer: Actor,
): Fog {
  if (viewer.role === "admin" || !light || !hasDarkness(light) || light.sceneId !== fog.sceneId) return fog;
  const { width, height } = scene;
  const g: FogGeometry = { cellSize: fog.cellSize, offsetX: fog.offsetX, offsetY: fog.offsetY };
  const darkness = darknessRuns(light, g, width, height);
  const visible = visibleCellRuns(g, width, height, darkness, sightSourcesFor(tokens, scene, viewer));
  const lit = lightedMask(maskFor(fog, viewer.userId), g, width, height, visible);
  return { ...fog, everyone: lit, players: [] };
}

/** Celle rivelate di una maschera come terne in forma `covered` (per il terreno e l'aiuto visivo). */
export function revealedRuns(mask: FogMask, g: FogGeometry, width: number, height: number): number[] {
  if (mask.base === "covered") return normalizeRuns(mask.runs);
  const [c0, r0, c1, r1] = sceneCellRange(g, width, height);
  const universe: number[] = [];
  for (let r = r0; r < r1; r++) universe.push(r, c0, c1);
  return subtractRuns(universe, mask.runs);
}

/**
 * Terreno difficile visibile a un giocatore: le coppie (colonna, riga) della griglia della scena il cui centro
 * cade in una cella rivelata E vista per lui (`fog` è già la nebbia effettiva del giocatore). Senza nebbia, tutte.
 */
export function difficultRevealed(
  difficult: readonly number[],
  grid: Pick<Scene["grid"], "cellSize" | "offsetX" | "offsetY">,
  fog: Fog | null,
  viewerUserId: string,
): number[] {
  if (!fog) return [...difficult];
  const mask = maskFor(fog, viewerUserId);
  const g: FogGeometry = { cellSize: fog.cellSize, offsetX: fog.offsetX, offsetY: fog.offsetY };
  const out: number[] = [];
  for (let i = 0; i + 1 < difficult.length; i += 2) {
    const x = grid.offsetX + (difficult[i]! + 0.5) * grid.cellSize;
    const y = grid.offsetY + (difficult[i + 1]! + 0.5) * grid.cellSize;
    if (isCellRevealed(mask, cellCol(g, x), cellRow(g, y))) out.push(difficult[i]!, difficult[i + 1]!);
  }
  return out;
}
