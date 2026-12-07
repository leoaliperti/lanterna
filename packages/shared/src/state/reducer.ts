import type { StateChange } from "./changes.js";
import { CommandSchema, type Command, type ScenePatch, type TokenPatch } from "./commands.js";
import { err, MESSAGES } from "./errors.js";
import { clampToScene, isInsideScene, normalizeRotation, snapToGrid } from "./grid.js";
import {
  GridSchema,
  LIMITS,
  type Actor,
  type CampaignState,
  type Scene,
  type Token,
} from "./schema.js";
import { isGm } from "./view.js";
import { deepEqual } from "./filter.js";
import {
  COVERED_MASK,
  FogGeometrySchema,
  REVEALED_MASK,
  maskCover,
  maskReveal,
  masksEqual,
  rasterizeShape,
  runCount,
  type Fog,
  type FogMask,
  type FogTarget,
  type PlayerMask,
} from "./fog.js";
import { WallSchema } from "./walls.js";
import { PropSchema, type Prop, type PropPatch } from "./props.js";
import type { WallPatch } from "./commands.js";
import { DEFAULT_CLOCK, combatOf, fogOf, lightOf, propsOf, wallsOf } from "./schema.js";
import { paintLightRuns, type LightLayer } from "./light.js";
import { TerrainVisibilitySchema, type TerrainVisibility } from "./terrain.js";
import { hasEnded, type GameTime } from "./effect-time.js";
import {
  done,
  findScene,
  findVisibleToken,
  isMember,
  replaceToken,
  tokenChange,
  type ApplyResult,
} from "./reducer-util.js";
import { Tick, applyCombatCommand, playerMoveInCombat, removeParticipant, writeCombat } from "./combat-reducer.js";
import { damagePatch, dropEffect, healPatch, resolveTarget, tempHpPatch, withCondition, withEffects, withoutCondition } from "./combat-ops.js";
import { DEAD_CONDITION, derivedEffectId, type Combat, type Effect, type GroupAction } from "./combat.js";

/**
 * Riduttore puro: `applyCommand(state, command, actor)`.
 * - non muta mai `state` (restituisce un nuovo oggetto);
 * - non lancia eccezioni: ogni input (anche non validato) produce `ok` o un errore tipizzato;
 * - controlla i PERMESSI: è l'unica fonte di verità, il server non deve rifarli altrove;
 * - restituisce i cambiamenti interni (da filtrare per utente) e i comandi inversi (per annulla).
 *
 * Ordine dei controlli, pensato per non rivelare nulla ai giocatori:
 * 1. forma del comando (Zod) -> INVALID, indipendente dallo stato;
 * 2. comandi solo-GM -> FORBIDDEN prima di guardare lo stato;
 * 3. ricerca dell'oggetto **tra quelli visibili all'attore** -> NOT_FOUND
 *    (un token nascosto e uno inesistente sono indistinguibili);
 * 4. proprietà e campi consentiti -> FORBIDDEN;
 * 5. vincoli che dipendono dallo stato (limiti mappa, id duplicati) -> INVALID / CONFLICT.
 */

export type { ApplyResult };

/** Campi di un token che il proprietario (giocatore) può modificare con `token.update`. */
// Nessun campo: le condizioni dei token (e gli effetti che le applicano) sono solo del GM.
export const PLAYER_EDITABLE_TOKEN_FIELDS: readonly (keyof TokenPatch)[] = [];

export function applyCommand(state: CampaignState, command: unknown, actor: Actor): ApplyResult {
  const parsed = CommandSchema.safeParse(command);
  if (!parsed.success) return err("INVALID", MESSAGES.invalidCommand);
  try {
    return apply(state, parsed.data, actor);
  } catch {
    // Difesa in profondità: nessuna eccezione deve uscire dal riduttore.
    return err("INVALID", MESSAGES.invalidCommand);
  }
}

function apply(state: CampaignState, cmd: Command, actor: Actor): ApplyResult {
  const gm = isGm(actor);
  const combat = applyCombatCommand(state, cmd, actor);
  if (combat) return combat;
  switch (cmd.type) {
    case "token.move": {
      const token = findVisibleToken(state, cmd.tokenId, actor);
      if (!token) return err("NOT_FOUND", MESSAGES.tokenNotFound);
      if (!gm && token.ownerUserId !== actor.userId) return err("FORBIDDEN", MESSAGES.notOwner);
      const scene = findScene(state, token.sceneId);
      if (!scene) return err("NOT_FOUND", MESSAGES.sceneNotFound);
      if (!isInsideScene(cmd.x, cmd.y, scene)) return err("INVALID", MESSAGES.outOfBounds);
      const snap = cmd.snap ?? scene.grid.snap;
      const raw = snap ? snapToGrid(cmd.x, cmd.y, token.size, scene.grid) : { x: cmd.x, y: cmd.y };
      const pos = clampToScene(raw.x, raw.y, scene);
      if (pos.x === token.x && pos.y === token.y) return done(state, state, [], []);
      // In combattimento il giocatore muove solo il proprio token, nel suo turno, entro la velocità (muri e terreno contano).
      let withCombat = state;
      let inverse: Command[] = [];
      if (!gm) {
        const check = playerMoveInCombat(state, token, scene, pos);
        if (!check.ok) return err(check.code, check.message);
        if (check.combat) {
          const before = combatOf(state, scene.id);
          withCombat = writeCombat(state, scene.id, check.combat);
          inverse = [{ type: "combat.restore", sceneId: scene.id, combat: before }];
        }
      }
      const next: Token = { ...token, x: pos.x, y: pos.y };
      return done(state, replaceToken(withCombat, next), [tokenChange(state, token, next)], [
        { type: "token.move", tokenId: token.id, x: token.x, y: token.y, snap: false },
        ...inverse,
      ]);
    }

    case "terrain.paint": {
      if (!gm) return err("FORBIDDEN", MESSAGES.gmOnly);
      const scene = findScene(state, cmd.sceneId);
      if (!scene) return err("NOT_FOUND", MESSAGES.sceneNotFound);
      // Celle davvero cambiate: solo quelle entrano nell'inverso (annulla = il contrario, sulle stesse celle).
      const have = new Set<number>();
      const cur = scene.difficult ?? [];
      for (let i = 0; i + 1 < cur.length; i += 2) have.add(cur[i]! * 1000003 + cur[i + 1]!);
      const changed: number[] = [];
      const seen = new Set<number>();
      for (let i = 0; i + 1 < cmd.cells.length; i += 2) {
        const k = cmd.cells[i]! * 1000003 + cmd.cells[i + 1]!;
        if (seen.has(k)) continue;
        seen.add(k);
        if (have.has(k) === cmd.paint) continue; // già com'è
        changed.push(cmd.cells[i]!, cmd.cells[i + 1]!);
      }
      if (changed.length === 0) return done(state, state, [], []);
      const set = new Map<number, [number, number]>();
      for (let i = 0; i + 1 < cur.length; i += 2) set.set(cur[i]! * 1000003 + cur[i + 1]!, [cur[i]!, cur[i + 1]!]);
      for (let i = 0; i + 1 < changed.length; i += 2) {
        const k = changed[i]! * 1000003 + changed[i + 1]!;
        if (cmd.paint) set.set(k, [changed[i]!, changed[i + 1]!]);
        else set.delete(k);
      }
      if (set.size > LIMITS.maxTerrainCells) return err("INVALID", MESSAGES.tooMany);
      const rest = withoutDifficult(scene);
      const flat = [...set.values()].sort((a, b) => a[1] - b[1] || a[0] - b[0]).flat();
      const next: Scene = flat.length > 0 ? { ...rest, difficult: flat } : rest;
      return done(
        state,
        { ...state, scenes: state.scenes.map((s) => (s.id === scene.id ? next : s)) },
        [{ type: "scene", before: scene, after: next, activeSceneId: state.activeSceneId, fog: fogOf(state, scene.id) }],
        [{ type: "terrain.paint", sceneId: scene.id, paint: !cmd.paint, cells: changed }],
      );
    }

    case "token.create": {
      if (!gm) return err("FORBIDDEN", MESSAGES.gmOnly);
      const t = cmd.token;
      const scene = findScene(state, t.sceneId);
      if (!scene) return err("NOT_FOUND", MESSAGES.sceneNotFound);
      if (state.tokens.some((x) => x.id === t.id)) return err("CONFLICT", MESSAGES.duplicateId);
      if (state.tokens.length >= LIMITS.maxTokens) return err("INVALID", MESSAGES.tooMany);
      if (!isInsideScene(t.x, t.y, scene)) return err("INVALID", MESSAGES.outOfBounds);
      if (t.ownerUserId !== null && !isMember(state, t.ownerUserId)) {
        return err("INVALID", MESSAGES.unknownOwner);
      }
      const next: Token = { ...t, rotation: normalizeRotation(t.rotation) };
      if (next.faction === null) delete next.faction;
      if (next.effects && next.effects.length === 0) delete next.effects;
      if (!effectsAnchored(state, next)) return err("INVALID", MESSAGES.unknownTurnOf);
      return done(state, { ...state, tokens: [...state.tokens, next] }, [tokenChange(state, null, next)], [
        { type: "token.delete", tokenId: next.id },
      ]);
    }

    case "token.update": {
      const token = findVisibleToken(state, cmd.tokenId, actor);
      if (!token) return err("NOT_FOUND", MESSAGES.tokenNotFound);
      const patch = cmd.patch;
      if (!gm) {
        if (token.ownerUserId !== actor.userId) return err("FORBIDDEN", MESSAGES.notOwner);
        const keys = Object.keys(patch) as (keyof TokenPatch)[];
        if (keys.some((k) => !PLAYER_EDITABLE_TOKEN_FIELDS.includes(k))) {
          return err("FORBIDDEN", MESSAGES.fieldForbidden);
        }
      }
      if (patch.ownerUserId != null && !isMember(state, patch.ownerUserId)) {
        return err("INVALID", MESSAGES.unknownOwner);
      }
      const next: Token = { ...token };
      const old: TokenPatch = {};
      for (const key of Object.keys(patch) as (keyof TokenPatch)[]) {
        const value = key === "rotation" ? normalizeRotation(patch.rotation as number) : patch[key];
        (next as Record<string, unknown>)[key] = value;
        (old as Record<string, unknown>)[key] =
          key === "vision" || key === "faction" ? (token[key] ?? null) : key === "effects" ? (token.effects ?? []) : key === "deathHp" ? (token.deathHp ?? null) : token[key];
      }
      // Forma canonica: niente `faction` nullo, `effects` vuoto o `deathHp` nullo.
      if (next.faction === null) delete next.faction;
      if (next.effects && next.effects.length === 0) delete next.effects;
      if (next.deathHp === null) delete next.deathHp;
      if (patch.effects && !effectsAnchored(state, next)) return err("INVALID", MESSAGES.unknownTurnOf);
      // "Morto" (condizione): PF a 0 e ricordo dei PF di prima; tornando in vita si ripristinano.
      const wasDead = hasDeadCondition(token);
      const isDead = hasDeadCondition(next);
      if (next.health && !wasDead && isDead && next.health.current > 0) {
        next.deathHp = next.health.current;
        next.health = { ...next.health, current: 0 };
        if (!("health" in old)) old.health = token.health;
        if (!("deathHp" in old)) old.deathHp = token.deathHp ?? null;
      } else if (next.health && wasDead && !isDead && token.deathHp !== undefined) {
        next.health = { ...next.health, current: Math.min(token.deathHp, next.health.max) };
        delete next.deathHp;
        if (!("health" in old)) old.health = token.health;
        if (!("deathHp" in old)) old.deathHp = token.deathHp;
      }
      if (JSON.stringify(next) === JSON.stringify(token)) return done(state, state, [], []);
      const cascade = deathCascade(state, token, next);
      return done(state, replaceToken(cascade?.state ?? state, next), [tokenChange(state, token, next), ...(cascade?.changes ?? [])], [
        { type: "token.update", tokenId: token.id, patch: old },
        ...(cascade?.inverse ?? []),
      ]);
    }

    case "token.delete": {
      if (!gm) return err("FORBIDDEN", MESSAGES.gmOnly);
      const token = state.tokens.find((t) => t.id === cmd.tokenId);
      if (!token) return err("NOT_FOUND", MESSAGES.tokenNotFound);
      const cascade = deleteTokenCascade(state, token);
      return done(
        state,
        cascade.state,
        [tokenChange(state, token, null), ...cascade.changes],
        [{ type: "token.create", token }, ...cascade.inverse],
      );
    }

    case "scene.create": {
      if (!gm) return err("FORBIDDEN", MESSAGES.gmOnly);
      if (state.scenes.some((s) => s.id === cmd.scene.id)) return err("CONFLICT", MESSAGES.duplicateId);
      if (state.scenes.length >= LIMITS.maxScenes) return err("INVALID", MESSAGES.tooMany);
      const scene = cmd.scene;
      return done(
        state,
        { ...state, scenes: [...state.scenes, scene] },
        [{ type: "scene", before: null, after: scene, activeSceneId: state.activeSceneId }],
        [{ type: "scene.delete", sceneId: scene.id }],
      );
    }

    case "scene.update": {
      if (!gm) return err("FORBIDDEN", MESSAGES.gmOnly);
      const scene = findScene(state, cmd.sceneId);
      if (!scene) return err("NOT_FOUND", MESSAGES.sceneNotFound);
      const next: Scene = { ...scene, ...cmd.patch };
      if (JSON.stringify(next) === JSON.stringify(scene)) return done(state, state, [], []);
      const old: Record<string, unknown> = {};
      for (const k of Object.keys(cmd.patch) as (keyof Scene)[]) old[k] = scene[k];
      const oldPatch = old as ScenePatch;
      let s1: CampaignState = { ...state, scenes: state.scenes.map((s) => (s.id === scene.id ? next : s)) };
      const changes: StateChange[] = [
        { type: "scene", before: scene, after: next, activeSceneId: state.activeSceneId, fog: fogOf(state, scene.id) },
      ];
      const inverse: Command[] = [{ type: "scene.update", sceneId: scene.id, patch: oldPatch }];
      // Se la mappa si rimpicciolisce, i token restano dentro i nuovi limiti.
      for (const t of state.tokens) {
        if (t.sceneId !== scene.id || isInsideScene(t.x, t.y, next)) continue;
        const pos = clampToScene(t.x, t.y, next);
        const moved: Token = { ...t, ...pos };
        s1 = replaceToken(s1, moved);
        changes.push(tokenChange(state, t, moved));
        inverse.push({ type: "token.move", tokenId: t.id, x: t.x, y: t.y, snap: false });
      }
      return done(state, s1, changes, inverse);
    }

    // -----------------------------------------------------------------------
    // Luce per area (M11) e visibilità del terreno difficile: solo GM
    // -----------------------------------------------------------------------

    case "light.paint": {
      if (!gm) return err("FORBIDDEN", MESSAGES.gmOnly);
      const scene = findScene(state, cmd.sceneId);
      if (!scene) return err("NOT_FOUND", MESSAGES.sceneNotFound);
      const before = lightOf(state, scene.id);
      // La griglia della luce è quella della scena alla prima pennellata, poi resta quella.
      const geo = before
        ? { success: true as const, data: before.geometry }
        : FogGeometrySchema.safeParse({ cellSize: scene.grid.cellSize, offsetX: scene.grid.offsetX, offsetY: scene.grid.offsetY });
      if (!geo.success) return err("INVALID", MESSAGES.invalidCommand);
      const cells = rasterizeShape(cmd.shape, geo.data, scene.width, scene.height);
      const painted = paintLightRuns(before?.dim ?? [], before?.dark ?? [], cells, cmd.level);
      if (runCount(painted.dim) + runCount(painted.dark) > LIMITS.fogMaxRuns) return err("INVALID", MESSAGES.tooMany);
      const layer: LightLayer | null =
        painted.dim.length + painted.dark.length > 0
          ? { sceneId: scene.id, geometry: geo.data, dim: painted.dim, dark: painted.dark }
          : null;
      return setLight(state, scene.id, layer, [{ type: "light.restore", sceneId: scene.id, layer: before }]);
    }

    case "light.restore": {
      if (!gm) return err("FORBIDDEN", MESSAGES.gmOnly);
      const scene = findScene(state, cmd.sceneId);
      if (!scene) return err("NOT_FOUND", MESSAGES.sceneNotFound);
      if (cmd.layer && cmd.layer.sceneId !== scene.id) return err("INVALID", MESSAGES.invalidCommand);
      const before = lightOf(state, scene.id);
      return setLight(state, scene.id, cmd.layer, [{ type: "light.restore", sceneId: scene.id, layer: before }]);
    }

    case "terrain.setVisibility": {
      if (!gm) return err("FORBIDDEN", MESSAGES.gmOnly);
      const scene = findScene(state, cmd.sceneId);
      if (!scene) return err("NOT_FOUND", MESSAGES.sceneNotFound);
      if (cmd.visibility.kind === "players" && cmd.visibility.userIds.some((u) => !isPlayer(state, u))) {
        return err("INVALID", MESSAGES.unknownPlayer);
      }
      const prev: TerrainVisibility = scene.difficultVisibility ?? { kind: "all" };
      if (deepEqual(prev, cmd.visibility)) return done(state, state, [], []);
      // Forma canonica: "tutti" è l'assenza del campo.
      const next: Scene = { ...scene };
      if (cmd.visibility.kind === "all") delete next.difficultVisibility;
      else next.difficultVisibility = TerrainVisibilitySchema.parse(cmd.visibility);
      return done(
        state,
        { ...state, scenes: state.scenes.map((s) => (s.id === scene.id ? next : s)) },
        [{ type: "scene", before: scene, after: next, activeSceneId: state.activeSceneId, fog: fogOf(state, scene.id) }],
        [{ type: "terrain.setVisibility", sceneId: scene.id, visibility: prev }],
      );
    }

    case "scene.setGrid": {
      if (!gm) return err("FORBIDDEN", MESSAGES.gmOnly);
      const scene = findScene(state, cmd.sceneId);
      if (!scene) return err("NOT_FOUND", MESSAGES.sceneNotFound);
      const grid = GridSchema.safeParse({ ...scene.grid, ...cmd.grid });
      if (!grid.success) return err("INVALID", MESSAGES.invalidCommand);
      const next: Scene = { ...scene, grid: grid.data };
      if (JSON.stringify(next) === JSON.stringify(scene)) return done(state, state, [], []);
      return done(
        state,
        { ...state, scenes: state.scenes.map((s) => (s.id === scene.id ? next : s)) },
        [{ type: "scene", before: scene, after: next, activeSceneId: state.activeSceneId, fog: fogOf(state, scene.id) }],
        [{ type: "scene.setGrid", sceneId: scene.id, grid: { ...scene.grid } }],
      );
    }

    case "scene.delete": {
      if (!gm) return err("FORBIDDEN", MESSAGES.gmOnly);
      const scene = findScene(state, cmd.sceneId);
      if (!scene) return err("NOT_FOUND", MESSAGES.sceneNotFound);
      const wasActive = state.activeSceneId === scene.id;
      const changes: StateChange[] = [];
      const inverse: Command[] = [{ type: "scene.create", scene }];
      let s1: CampaignState = state;
      if (wasActive) {
        // Prima si disattiva: i giocatori ricevono "nessuna scena" e nient'altro.
        changes.push({ type: "activeScene", before: scene.id, after: null, scene: null, tokens: [], fog: null, walls: [], light: null });
        s1 = { ...s1, activeSceneId: null };
      }
      const removed = state.tokens.filter((t) => t.sceneId === scene.id);
      for (const t of removed) {
        changes.push(tokenChange(s1, t, null));
        inverse.push({ type: "token.create", token: t });
      }
      const fog = fogOf(state, scene.id);
      for (const p of propsOf(state, scene.id)) {
        changes.push({ type: "prop", before: p, after: null, activeSceneId: s1.activeSceneId, fog });
        inverse.push({ type: "prop.create", prop: p });
      }
      for (const w of wallsOf(state, scene.id)) {
        changes.push({ type: "wall", before: w, after: null, activeSceneId: s1.activeSceneId, fog });
        inverse.push({ type: "wall.add", wall: w });
      }
      if (fog) {
        changes.push(fogChange(s1, scene.id, fog, null));
        inverse.push({ type: "fog.restore", fog });
      }
      const combat = combatOf(state, scene.id);
      if (combat) inverse.push({ type: "combat.restore", sceneId: scene.id, combat });
      const layer = lightOf(state, scene.id);
      if (layer) {
        changes.push({ type: "light", sceneId: scene.id, before: layer, after: null });
        inverse.push({ type: "light.restore", sceneId: scene.id, layer });
        s1 = withLights(s1, (s1.lights ?? []).filter((l) => l.sceneId !== scene.id));
      }
      const removedIds = new Set(removed.map((t) => t.id));
      const touchedGroups = (state.groups ?? []).filter((g) => g.tokenIds.some((id) => removedIds.has(id)));
      for (const g of touchedGroups) inverse.push({ type: "group.restore", groupId: g.id, group: g });
      if (wasActive) inverse.push({ type: "scene.activate", sceneId: scene.id });
      changes.push({ type: "scene", before: scene, after: null, activeSceneId: s1.activeSceneId, fog: null });
      s1 = {
        ...s1,
        ...(state.combats ? { combats: state.combats.filter((c) => c.sceneId !== scene.id) } : {}),
        ...(state.groups ? { groups: state.groups.map((g) => ({ ...g, tokenIds: g.tokenIds.filter((id) => !removedIds.has(id)) })) } : {}),
        scenes: s1.scenes.filter((s) => s.id !== scene.id),
        tokens: s1.tokens.filter((t) => t.sceneId !== scene.id),
        ...(state.fogs ? { fogs: state.fogs.filter((f) => f.sceneId !== scene.id) } : {}),
        ...(state.walls ? { walls: state.walls.filter((w) => w.sceneId !== scene.id) } : {}),
        ...(state.props ? { props: state.props.filter((p) => p.sceneId !== scene.id) } : {}),
      };
      return done(state, s1, changes, inverse);
    }

    case "clock.set": {
      if (!gm) return err("FORBIDDEN", MESSAGES.gmOnly);
      const before = state.clock ?? DEFAULT_CLOCK;
      const after = { day: cmd.day ?? before.day, minute: cmd.minute ?? before.minute };
      if (after.day === before.day && after.minute === before.minute) return done(state, state, [], []);
      // Gli effetti fuori dal combattimento scadono quando l'orologio li raggiunge (anche saltando avanti).
      const swept = expireTimedEffects(state.tokens, after);
      const tokens = swept.tokens.length ? state.tokens.map((t) => swept.tokens.find((n) => n.id === t.id) ?? t) : state.tokens;
      return done(
        state,
        { ...state, clock: after, tokens },
        [{ type: "clock", before, after }, ...swept.changes.map(([b, a]) => tokenChange(state, b, a))],
        [{ type: "clock.set", day: before.day, minute: before.minute }, ...swept.inverse],
      );
    }
    case "scene.activate": {
      if (!gm) return err("FORBIDDEN", MESSAGES.gmOnly);
      const target = cmd.sceneId === null ? null : findScene(state, cmd.sceneId);
      if (target === undefined) return err("NOT_FOUND", MESSAGES.sceneNotFound);
      const after = target ? target.id : null;
      if (after === state.activeSceneId) return done(state, state, [], []);
      return done(
        state,
        { ...state, activeSceneId: after },
        [
          {
            type: "activeScene",
            before: state.activeSceneId,
            after,
            scene: target,
            tokens: target ? state.tokens.filter((t) => t.sceneId === target.id) : [],
            fog: target ? fogOf(state, target.id) : null,
            walls: target ? wallsOf(state, target.id) : [],
            props: target ? propsOf(state, target.id) : [],
            light: target ? lightOf(state, target.id) : null,
          },
        ],
        [{ type: "scene.activate", sceneId: state.activeSceneId }],
      );
    }

    case "scene.duplicate": {
      if (!gm) return err("FORBIDDEN", MESSAGES.gmOnly);
      const src = findScene(state, cmd.sceneId);
      if (!src) return err("NOT_FOUND", MESSAGES.sceneNotFound);
      const id = cmd.newSceneId;
      // Id derivati da `newSceneId`: stesso comando, stesso risultato (annulla/ripeti).
      const subs: Command[] = [{ type: "scene.create", scene: { ...src, id, name: cmd.name } }];
      state.tokens
        .filter((t) => t.sceneId === src.id)
        .forEach((t, i) => {
          const copy: Token = { ...t, id: `${id}-t${i}`, sceneId: id };
          delete copy.effects;
          subs.push({ type: "token.create", token: copy });
        });
      wallsOf(state, src.id).forEach((w, i) => subs.push({ type: "wall.add", wall: { ...w, id: `${id}-w${i}`, sceneId: id } }));
      propsOf(state, src.id).forEach((p, i) => subs.push({ type: "prop.create", prop: { ...p, id: `${id}-p${i}`, sceneId: id } }));
      const fog = fogOf(state, src.id);
      if (fog) subs.push({ type: "fog.restore", fog: { ...fog, sceneId: id } });
      const r = applyCommands(state, subs, actor);
      if (!r.ok) return r;
      return { ...r, inverse: [{ type: "scene.delete", sceneId: id }] };
    }

    // -----------------------------------------------------------------------
    // Oggetti di scena e livelli (M10): solo GM
    // -----------------------------------------------------------------------

    case "prop.create": {
      if (!gm) return err("FORBIDDEN", MESSAGES.gmOnly);
      const p = cmd.prop;
      const scene = findScene(state, p.sceneId);
      if (!scene) return err("NOT_FOUND", MESSAGES.sceneNotFound);
      const props = state.props ?? [];
      if (props.some((x) => x.id === p.id)) return err("CONFLICT", MESSAGES.duplicateId);
      if (props.length >= LIMITS.maxProps) return err("INVALID", MESSAGES.tooMany);
      if (!isInsideScene(p.x, p.y, scene)) return err("INVALID", MESSAGES.outOfBounds);
      const next: Prop = { ...p, rotation: normalizeRotation(p.rotation) };
      return done(
        state,
        { ...state, props: [...props, next] },
        [propChange(state, null, next)],
        [{ type: "prop.delete", propId: next.id }],
      );
    }

    case "prop.update": {
      if (!gm) return err("FORBIDDEN", MESSAGES.gmOnly);
      const prop = (state.props ?? []).find((p) => p.id === cmd.propId);
      if (!prop) return err("NOT_FOUND", MESSAGES.propNotFound);
      const scene = findScene(state, prop.sceneId);
      if (!scene) return err("NOT_FOUND", MESSAGES.sceneNotFound);
      const merged = { ...prop, ...cmd.patch };
      if (cmd.patch.rotation !== undefined) merged.rotation = normalizeRotation(cmd.patch.rotation);
      const parsed = PropSchema.safeParse(merged);
      if (!parsed.success) return err("INVALID", MESSAGES.invalidCommand);
      const next = parsed.data;
      if (!isInsideScene(next.x, next.y, scene)) return err("INVALID", MESSAGES.outOfBounds);
      if (deepEqual(next, prop)) return done(state, state, [], []);
      const old: Record<string, unknown> = {};
      for (const k of Object.keys(cmd.patch) as (keyof PropPatch)[]) old[k] = prop[k];
      return done(
        state,
        { ...state, props: (state.props ?? []).map((p) => (p.id === prop.id ? next : p)) },
        [propChange(state, prop, next)],
        [{ type: "prop.update", propId: prop.id, patch: old as PropPatch }],
      );
    }

    case "prop.delete": {
      if (!gm) return err("FORBIDDEN", MESSAGES.gmOnly);
      const prop = (state.props ?? []).find((p) => p.id === cmd.propId);
      if (!prop) return err("NOT_FOUND", MESSAGES.propNotFound);
      return done(
        state,
        { ...state, props: (state.props ?? []).filter((p) => p.id !== prop.id) },
        [propChange(state, prop, null)],
        [{ type: "prop.create", prop }],
      );
    }

    // -----------------------------------------------------------------------
    // Nebbia di guerra (M6): solo GM
    // -----------------------------------------------------------------------

    case "fog.enable": {
      if (!gm) return err("FORBIDDEN", MESSAGES.gmOnly);
      const scene = findScene(state, cmd.sceneId);
      if (!scene) return err("NOT_FOUND", MESSAGES.sceneNotFound);
      if (fogOf(state, scene.id)) return err("CONFLICT", MESSAGES.fogExists);
      const geometry = FogGeometrySchema.safeParse({
        cellSize: cmd.cellSize ?? scene.grid.cellSize,
        offsetX: cmd.offsetX ?? (cmd.cellSize === undefined ? scene.grid.offsetX : 0),
        offsetY: cmd.offsetY ?? (cmd.cellSize === undefined ? scene.grid.offsetY : 0),
      });
      if (!geometry.success) return err("INVALID", MESSAGES.invalidCommand);
      const fog: Fog = {
        sceneId: scene.id,
        ...geometry.data,
        lighting: cmd.lighting ?? "bright",
        everyone: cmd.initial === "covered" ? COVERED_MASK : REVEALED_MASK,
        players: [],
      };
      return setFog(state, scene.id, fog, [{ type: "fog.disable", sceneId: scene.id }]);
    }

    case "fog.disable": {
      if (!gm) return err("FORBIDDEN", MESSAGES.gmOnly);
      const fog = fogOf(state, cmd.sceneId);
      if (!fog) return err("NOT_FOUND", MESSAGES.fogNotFound);
      return setFog(state, cmd.sceneId, null, [{ type: "fog.restore", fog }]);
    }

    case "fog.restore": {
      if (!gm) return err("FORBIDDEN", MESSAGES.gmOnly);
      const scene = findScene(state, cmd.fog.sceneId);
      if (!scene) return err("NOT_FOUND", MESSAGES.sceneNotFound);
      if (cmd.fog.players.some((p) => !isPlayer(state, p.userId))) return err("INVALID", MESSAGES.unknownPlayer);
      const before = fogOf(state, scene.id);
      const fog = normalizeFog(cmd.fog);
      return setFog(
        state,
        scene.id,
        fog,
        [before ? { type: "fog.restore", fog: before } : { type: "fog.disable", sceneId: scene.id }],
      );
    }

    case "fog.setLighting": {
      if (!gm) return err("FORBIDDEN", MESSAGES.gmOnly);
      const fog = fogOf(state, cmd.sceneId);
      if (!fog) return err("NOT_FOUND", MESSAGES.fogNotFound);
      return setFog(state, cmd.sceneId, { ...fog, lighting: cmd.lighting }, [{ type: "fog.restore", fog }]);
    }

    case "fog.reveal":
    case "fog.cover":
    case "fog.revealAll":
    case "fog.coverAll": {
      if (!gm) return err("FORBIDDEN", MESSAGES.gmOnly);
      const scene = findScene(state, cmd.sceneId);
      if (!scene) return err("NOT_FOUND", MESSAGES.sceneNotFound);
      const fog = fogOf(state, scene.id);
      if (!fog) return err("NOT_FOUND", MESSAGES.fogNotFound);
      if (cmd.target.kind === "players" && cmd.target.userIds.some((u) => !isPlayer(state, u))) {
        return err("INVALID", MESSAGES.unknownPlayer);
      }
      let op: (m: FogMask) => FogMask;
      if (cmd.type === "fog.revealAll") op = () => REVEALED_MASK;
      else if (cmd.type === "fog.coverAll") op = () => COVERED_MASK;
      else {
        const cells = rasterizeShape(cmd.shape, fog, scene.width, scene.height);
        op = cmd.type === "fog.reveal" ? (m) => maskReveal(m, cells) : (m) => maskCover(m, cells);
      }
      const next = applyFogOp(fog, cmd.target, op);
      if (!next) return err("INVALID", MESSAGES.tooMany);
      return setFog(state, scene.id, next, [{ type: "fog.restore", fog }]);
    }

    // -----------------------------------------------------------------------
    // Muri e porte (M6): solo GM
    // -----------------------------------------------------------------------

    case "wall.add": {
      if (!gm) return err("FORBIDDEN", MESSAGES.gmOnly);
      const w = cmd.wall;
      const scene = findScene(state, w.sceneId);
      if (!scene) return err("NOT_FOUND", MESSAGES.sceneNotFound);
      const walls = state.walls ?? [];
      if (walls.some((x) => x.id === w.id)) return err("CONFLICT", MESSAGES.duplicateId);
      if (walls.length >= LIMITS.maxWalls) return err("INVALID", MESSAGES.tooMany);
      if (!isInsideScene(w.x1, w.y1, scene) || !isInsideScene(w.x2, w.y2, scene)) {
        return err("INVALID", MESSAGES.outOfBounds);
      }
      return done(
        state,
        { ...state, walls: [...walls, w] },
        [{ type: "wall", before: null, after: w, activeSceneId: state.activeSceneId, fog: fogOf(state, w.sceneId) }],
        [{ type: "wall.remove", wallId: w.id }],
      );
    }

    case "wall.update": {
      if (!gm) return err("FORBIDDEN", MESSAGES.gmOnly);
      const wall = (state.walls ?? []).find((w) => w.id === cmd.wallId);
      if (!wall) return err("NOT_FOUND", MESSAGES.wallNotFound);
      const scene = findScene(state, wall.sceneId);
      if (!scene) return err("NOT_FOUND", MESSAGES.sceneNotFound);
      const parsed = WallSchema.safeParse({ ...wall, ...cmd.patch });
      if (!parsed.success) return err("INVALID", MESSAGES.invalidCommand);
      const next = parsed.data;
      if (!isInsideScene(next.x1, next.y1, scene) || !isInsideScene(next.x2, next.y2, scene)) {
        return err("INVALID", MESSAGES.outOfBounds);
      }
      if (deepEqual(next, wall)) return done(state, state, [], []);
      const old: Record<string, unknown> = {};
      for (const k of Object.keys(cmd.patch) as (keyof WallPatch)[]) old[k] = wall[k];
      return done(
        state,
        { ...state, walls: (state.walls ?? []).map((w) => (w.id === wall.id ? next : w)) },
        [{ type: "wall", before: wall, after: next, activeSceneId: state.activeSceneId, fog: fogOf(state, wall.sceneId) }],
        [{ type: "wall.update", wallId: wall.id, patch: old as WallPatch }],
      );
    }

    case "wall.remove": {
      if (!gm) return err("FORBIDDEN", MESSAGES.gmOnly);
      const wall = (state.walls ?? []).find((w) => w.id === cmd.wallId);
      if (!wall) return err("NOT_FOUND", MESSAGES.wallNotFound);
      return done(
        state,
        { ...state, walls: (state.walls ?? []).filter((w) => w.id !== wall.id) },
        [{ type: "wall", before: wall, after: null, activeSceneId: state.activeSceneId, fog: fogOf(state, wall.sceneId) }],
        [{ type: "wall.add", wall }],
      );
    }

    // -----------------------------------------------------------------------
    // Azioni di gruppo (M7)
    // -----------------------------------------------------------------------

    case "group.apply": {
      // Il giocatore può solo muovere e cambiare le condizioni dei propri token: il resto è del GM.
      if (!gm && !PLAYER_GROUP_ACTIONS.includes(cmd.action.kind)) return err("FORBIDDEN", MESSAGES.gmOnly);
      const sel = resolveTarget(state, cmd.target, actor);
      if (!sel.ok) return sel;
      const subs: Command[] = [];
      for (const id of sel.ids) {
        const t = state.tokens.find((x) => x.id === id);
        const sub = t ? expandAction(cmd.action, t) : null;
        if (sub) subs.push(sub);
      }
      if (subs.length === 0) return done(state, state, [], []);
      // Atomico: se un solo token non può subire l'azione, non cambia nulla.
      return applyCommands(state, subs, actor);
    }

    default:
      // I comandi di combattimento, effetti e gruppi sono già passati da `applyCombatCommand`.
      return err("INVALID", MESSAGES.invalidCommand);
  }
}

// Il giocatore sposta i propri token; condizioni ed effetti restano del GM.
const PLAYER_GROUP_ACTIONS: readonly GroupAction["kind"][] = ["move"];

/** Traduce un'azione di gruppo nel comando per un singolo token (o `null` se per lui non cambia nulla). */
function expandAction(action: GroupAction, t: Token): Command | null {
  const update = (patch: TokenPatch | null): Command | null => (patch ? { type: "token.update", tokenId: t.id, patch } : null);
  switch (action.kind) {
    case "damage":
      return update(
        damagePatch(t, action.amount, action.critical, action.damageType ? { type: action.damageType, magical: action.magical === true } : undefined),
      );
    case "heal":
      return update(healPatch(t, action.amount));
    case "tempHp":
      return update(tempHpPatch(t, action.amount));
    case "addCondition": {
      const conditions = withCondition(t.conditions, action.condition);
      return update(conditions === t.conditions ? null : { conditions });
    }
    case "removeCondition": {
      const conditions = withoutCondition(t.conditions, action.conditionId);
      return update(conditions === t.conditions ? null : { conditions });
    }
    case "addEffect": {
      const id = derivedEffectId(action.effect.id, t.id);
      if (t.effects?.some((e) => e.id === id)) return null;
      return { type: "effect.add", tokenId: t.id, effect: { ...action.effect, id } };
    }
    case "move":
      if (action.dx === 0 && action.dy === 0) return null;
      return { type: "token.move", tokenId: t.id, x: t.x + action.dx, y: t.y + action.dy, snap: false };
  }
}

/** La scena senza il campo `difficult` (forma canonica quando non c'è terreno). */
function withoutDifficult(scene: Scene): Scene {
  const copy: Scene = { ...scene };
  delete copy.difficult;
  return copy;
}

/**
 * Effetti fuori dal combattimento arrivati a scadenza sull'orologio `now`: li toglie (e toglie la condizione che
 * avevano aggiunto). Restituisce i token cambiati, le coppie prima/dopo e i comandi che ripristinano tutto.
 */
function expireTimedEffects(tokens: readonly Token[], now: GameTime): { tokens: Token[]; changes: [Token, Token][]; inverse: Command[] } {
  const out: Token[] = [];
  const changes: [Token, Token][] = [];
  const inverse: Command[] = [];
  for (const t of tokens) {
    const expired = (t.effects ?? []).filter((e) => e.until !== undefined && hasEnded(e.until, now));
    if (expired.length === 0) continue;
    let effects: Effect[] = [...(t.effects ?? [])];
    let conditions = t.conditions;
    for (const e of expired) ({ effects, conditions } = dropEffect(effects, conditions, e));
    const next = withEffects(t, effects, conditions);
    out.push(next);
    changes.push([t, next]);
    inverse.push({ type: "token.update", tokenId: t.id, patch: { effects: t.effects ?? [], conditions: t.conditions } });
  }
  return { tokens: out, changes, inverse };
}

function hasDeadCondition(token: Token): boolean {
  return token.conditions.some((c) => c.id === DEAD_CONDITION.id);
}

/**
 * "Morto" (flag) fuori dal combattimento: il token esce dall'ordine di iniziativa e, se torna in vita con
 * un combattimento attivo, rientra SENZA iniziativa (la tira di nuovo). Null se il flag non cambia o non c'è combattimento.
 */
function deathCascade(state: CampaignState, before: Token, after: Token): { state: CampaignState; changes: StateChange[]; inverse: Command[] } | null {
  const wasDead = hasDeadCondition(before);
  const isDead = hasDeadCondition(after);
  if (wasDead === isDead) return null;
  const combat = combatOf(state, after.sceneId);
  if (!combat) return null;
  const tick = new Tick(replaceToken(state, after));
  const inverse: Command[] = [{ type: "combat.restore", sceneId: combat.sceneId, combat }];
  const participant = combat.participants.find((p) => p.tokenId === after.id);
  let next: Combat | null;
  if (isDead && participant) {
    next = removeParticipant(tick, combat, participant.id);
  } else if (!isDead && !participant && combat.participants.length < LIMITS.maxParticipants) {
    next = {
      ...combat,
      participants: [...combat.participants, { id: after.id, tokenId: after.id, name: null, initiative: null, hidden: false, hideInitiative: false }],
    };
  } else {
    return null;
  }
  const others = (tick.state.combats ?? []).filter((c) => c.sceneId !== combat.sceneId);
  tick.state = { ...tick.state, combats: next ? [...others, next] : others };
  const fin = tick.finish();
  return { state: tick.state, changes: [...fin.changes, ...tick.notices], inverse: [...inverse, ...fin.inverse] };
}

/** Gli effetti del token sono ancorati a token esistenti della stessa scena (o a lui stesso)? */
function effectsAnchored(state: CampaignState, token: Token): boolean {
  return (token.effects ?? []).every(
    (e) => e.turnOf === null || e.turnOf === token.id || state.tokens.some((t) => t.id === e.turnOf && t.sceneId === token.sceneId),
  );
}

/**
 * Cosa succede attorno a un token che sparisce: esce dal combattimento (il turno passa oltre se era il
 * suo), esce dai gruppi, gli effetti degli altri token ancorati a lui passano a "il proprio turno".
 * Restituisce lo stato SENZA il token, i cambiamenti degli altri token e l'inverso (da applicare dopo `token.create`).
 */
function deleteTokenCascade(state: CampaignState, token: Token): { state: CampaignState; changes: StateChange[]; inverse: Command[] } {
  const tick = new Tick({ ...state, tokens: state.tokens.filter((t) => t.id !== token.id) });
  const inverse: Command[] = [];
  const combat = combatOf(state, token.sceneId);
  const participant = combat?.participants.find((p) => p.tokenId === token.id);
  if (combat && participant) {
    inverse.push({ type: "combat.restore", sceneId: combat.sceneId, combat });
    const next = removeParticipant(tick, combat, participant.id);
    const others = (tick.state.combats ?? []).filter((c) => c.sceneId !== combat.sceneId);
    tick.state = { ...tick.state, combats: next ? [...others, next] : others };
  }
  for (const t of tick.state.tokens) {
    if (t.sceneId === token.sceneId && t.effects?.some((e) => e.turnOf === token.id)) {
      tick.setToken({ ...t, effects: t.effects.map((e): Effect => (e.turnOf === token.id ? { ...e, turnOf: null } : e)) });
    }
  }
  for (const g of state.groups ?? []) {
    if (!g.tokenIds.includes(token.id)) continue;
    inverse.push({ type: "group.restore", groupId: g.id, group: g });
    tick.state = {
      ...tick.state,
      groups: (tick.state.groups ?? []).map((x) => (x.id === g.id ? { ...x, tokenIds: x.tokenIds.filter((id) => id !== token.id) } : x)),
    };
  }
  const fin = tick.finish();
  return { state: tick.state, changes: [...fin.changes, ...tick.notices], inverse: [...inverse, ...fin.inverse] };
}

function propChange(state: CampaignState, before: Prop | null, after: Prop | null): StateChange {
  const sceneId = (after ?? before)?.sceneId;
  return { type: "prop", before, after, activeSceneId: state.activeSceneId, fog: sceneId ? fogOf(state, sceneId) : null };
}

function isPlayer(state: CampaignState, userId: string): boolean {
  return state.members.some((m) => m.userId === userId && m.role === "player");
}

function fogChange(state: CampaignState, sceneId: string, before: Fog | null, after: Fog | null): StateChange {
  return {
    type: "fog",
    sceneId,
    before,
    after,
    activeSceneId: state.activeSceneId,
    scene: findScene(state, sceneId) ?? null,
    tokens: state.tokens.filter((t) => t.sceneId === sceneId),
    walls: wallsOf(state, sceneId),
    props: propsOf(state, sceneId),
  };
}

/** Sostituisce (o toglie) la luce di una scena. Forma canonica: ordinata per scena, nessun campo se vuota. */
function setLight(state: CampaignState, sceneId: string, layer: LightLayer | null, inverse: Command[]): ApplyResult {
  const before = lightOf(state, sceneId);
  if (deepEqual(before, layer)) return done(state, state, [], []);
  const others = (state.lights ?? []).filter((l) => l.sceneId !== sceneId);
  const lights = [...others, ...(layer ? [layer] : [])].sort((a, b) => (a.sceneId < b.sceneId ? -1 : a.sceneId > b.sceneId ? 1 : 0));
  return done(state, withLights(state, lights), [{ type: "light", sceneId, before, after: layer }], inverse);
}

/** Stato con l'elenco delle luci in forma canonica (campo assente se vuoto). */
function withLights(state: CampaignState, lights: LightLayer[]): CampaignState {
  const next: CampaignState = { ...state, lights };
  if (lights.length === 0) delete next.lights;
  return next;
}

/** Sostituisce (o toglie) la nebbia di una scena. */
function setFog(state: CampaignState, sceneId: string, fog: Fog | null, inverse: Command[]): ApplyResult {
  const before = fogOf(state, sceneId);
  if (deepEqual(before, fog)) return done(state, state, [], []);
  const others = (state.fogs ?? []).filter((f) => f.sceneId !== sceneId);
  const fogs = fog ? [...others, fog] : others;
  return done(state, { ...state, fogs }, [fogChange(state, sceneId, before, fog)], inverse);
}

/** Forma canonica: maschere personali ordinate e solo se diverse da quella di tutti. */
function normalizeFog(fog: Fog): Fog {
  const players = fog.players
    .filter((p) => !masksEqual(p.mask, fog.everyone))
    .sort((a, b) => (a.userId < b.userId ? -1 : a.userId > b.userId ? 1 : 0));
  return { ...fog, players };
}

/** Applica `op` alle maschere dei destinatari; `null` se una maschera supera i limiti. */
function applyFogOp(fog: Fog, target: FogTarget, op: (m: FogMask) => FogMask): Fog | null {
  let everyone = fog.everyone;
  let players: PlayerMask[];
  if (target.kind === "all") {
    everyone = op(fog.everyone);
    players = fog.players.map((p) => ({ userId: p.userId, mask: op(p.mask) }));
  } else {
    const ids = new Set(target.userIds);
    players = fog.players.map((p) => (ids.has(p.userId) ? { userId: p.userId, mask: op(p.mask) } : p));
    for (const id of ids) {
      if (!fog.players.some((p) => p.userId === id)) players.push({ userId: id, mask: op(fog.everyone) });
    }
  }
  const next = normalizeFog({ ...fog, everyone, players });
  if (next.players.length > LIMITS.fogMaxPlayers) return null;
  if ([next.everyone, ...next.players.map((p) => p.mask)].some((m) => runCount(m.runs) > LIMITS.fogMaxRuns)) return null;
  return next;
}

/**
 * Applica più comandi in modo atomico: o tutti o nessuno.
 * Gli inversi sono in ordine di applicazione inverso (pronti per essere riapplicati).
 */
export function applyCommands(state: CampaignState, commands: readonly unknown[], actor: Actor): ApplyResult {
  let cur = state;
  const changes: StateChange[] = [];
  const inverse: Command[] = [];
  for (const c of commands) {
    const r = applyCommand(cur, c, actor);
    if (!r.ok) return r;
    cur = r.state;
    changes.push(...r.changes);
    inverse.unshift(...r.inverse);
  }
  if (changes.length === 0) return { ok: true, state, changes: [], inverse: [] };
  return { ok: true, state: { ...cur, version: state.version + 1 }, changes, inverse };
}
