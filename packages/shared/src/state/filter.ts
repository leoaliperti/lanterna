import { z } from "zod";
import type { StateChange, VisibilityContext } from "./changes.js";
import type { Fog } from "./fog.js";
import { LightLayerSchema, type LightLayer } from "./light.js";
import { lightedFog } from "./lighting.js";
import type { Actor, Scene, Token } from "./schema.js";
import { PropViewSchema, type Prop } from "./props.js";
import {
  FogViewSchema,
  SceneViewSchema,
  TokenViewSchema,
  WallViewSchema,
  canSeeProp,
  canSeeScene,
  canSeeToken,
  isGm,
  projectFog,
  projectProp,
  projectScene,
  projectToken,
  projectWall,
  type FogView,
  type SceneView,
  type TokenView,
  type WallView,
  projectCombat,
} from "./view.js";
import { CombatViewSchema, GroupSchema } from "./combat.js";

/**
 * Eventi per un singolo utente (server -> client). Derivano SEMPRE dalle
 * proiezioni di `view.ts`: si calcola la vista del token/scena/muro/nebbia prima e
 * dopo il cambiamento e si invia solo la differenza. Così un token che diventa
 * nascosto (o finisce sotto la nebbia) è, per un giocatore, una "scomparsa"
 * (`token.deleted`) e uno che viene rivelato una "creazione" (`token.created`).
 */
export const ServerEventSchema = z.discriminatedUnion("type", [
  z.strictObject({
    type: z.literal("clock.changed"),
    clock: z.strictObject({ day: z.number().int().min(1), minute: z.number().int().min(0).max(1439) }),
  }),
  z.strictObject({ type: z.literal("token.created"), token: TokenViewSchema }),
  z.strictObject({
    type: z.literal("token.updated"),
    tokenId: z.string(),
    changes: TokenViewSchema.partial(),
  }),
  z.strictObject({ type: z.literal("token.deleted"), tokenId: z.string() }),
  z.strictObject({ type: z.literal("scene.created"), scene: SceneViewSchema }),
  z.strictObject({
    type: z.literal("scene.updated"),
    sceneId: z.string(),
    changes: SceneViewSchema.partial(),
  }),
  z.strictObject({ type: z.literal("scene.deleted"), sceneId: z.string() }),
  z.strictObject({
    type: z.literal("scene.activated"),
    sceneId: z.string().nullable(),
    /** La scena attivata e i suoi token visibili: il client sostituisce quelli della scena precedente. */
    scene: SceneViewSchema.nullable(),
    tokens: z.array(TokenViewSchema),
    /** Nebbia e muri visibili della scena attivata (M6): sostituiscono quelli precedenti. */
    fog: FogViewSchema.nullable().optional(),
    walls: z.array(WallViewSchema).optional(),
    /** Oggetti di scena visibili della scena attivata (M10). */
    props: z.array(PropViewSchema).optional(),
  }),
  z.strictObject({ type: z.literal("prop.created"), prop: PropViewSchema }),
  z.strictObject({ type: z.literal("prop.updated"), prop: PropViewSchema }),
  z.strictObject({ type: z.literal("prop.deleted"), propId: z.string() }),
  /** Nebbia di una scena sostituita per intero (`null` = nebbia tolta). */
  z.strictObject({ type: z.literal("fog.updated"), sceneId: z.string(), fog: FogViewSchema.nullable() }),
  /** Luce di una scena (M11): solo al GM. `null` = nessuna luce. */
  z.strictObject({ type: z.literal("light.updated"), sceneId: z.string(), light: LightLayerSchema.nullable() }),
  z.strictObject({ type: z.literal("wall.created"), wall: WallViewSchema }),
  z.strictObject({ type: z.literal("wall.updated"), wall: WallViewSchema }),
  z.strictObject({ type: z.literal("wall.deleted"), wallId: z.string() }),
  /** Combattimento di una scena sostituito per intero (`null` = non c'è più o non lo vedi). */
  z.strictObject({ type: z.literal("combat.updated"), sceneId: z.string(), combat: CombatViewSchema.nullable() }),
  /** Gruppi di token: solo GM. */
  z.strictObject({ type: z.literal("group.created"), group: GroupSchema }),
  z.strictObject({ type: z.literal("group.updated"), group: GroupSchema }),
  z.strictObject({ type: z.literal("group.deleted"), groupId: z.string() }),
  /**
   * Avvisi (M7), solo ai diretti interessati (GM e proprietario del token): non cambiano la vista, il client
   * decide come mostrarli (es. una riga discreta nel tracker, un lampo sul token).
   */
  z.strictObject({
    type: z.literal("combat.turn"),
    sceneId: z.string(),
    round: z.number().int(),
    participantId: z.string(),
    tokenId: z.string().nullable(),
  }),
  z.strictObject({
    type: z.literal("effect.expiring"),
    sceneId: z.string(),
    round: z.number().int(),
    tokenId: z.string(),
    effectId: z.string(),
    name: z.string(),
    remaining: z.number().int(),
  }),
  z.strictObject({
    type: z.literal("effect.expired"),
    sceneId: z.string(),
    round: z.number().int(),
    tokenId: z.string(),
    effectId: z.string(),
    name: z.string(),
    reason: z.enum(["elapsed", "combatEnded"]),
  }),
]);
export type ServerEvent = z.infer<typeof ServerEventSchema>;

export function deepEqual(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  if (typeof a !== "object" || typeof b !== "object" || a === null || b === null) return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((x, i) => deepEqual(x, b[i]));
  }
  const ka = Object.keys(a);
  const kb = Object.keys(b);
  if (ka.length !== kb.length) return false;
  const rb = b as Record<string, unknown>;
  const ra = a as Record<string, unknown>;
  return ka.every((k) => Object.prototype.hasOwnProperty.call(rb, k) && deepEqual(ra[k], rb[k]));
}

function diff<T extends object>(before: T, after: T): Partial<T> {
  const out: Partial<T> = {};
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]) as Set<keyof T>;
  for (const k of keys) {
    if (!deepEqual(before[k], after[k])) out[k] = after[k];
  }
  return out;
}

function tokenView(t: Token | null, viewer: Actor, activeSceneId: string | null, fog: Fog | null): TokenView | null {
  return t && canSeeToken(t, viewer, activeSceneId, fog) ? projectToken(t, viewer) : null;
}

function sceneView(s: Scene | null, viewer: Actor, activeSceneId: string | null, fog: Fog | null): SceneView | null {
  return s && canSeeScene(s, viewer, activeSceneId) ? projectScene(s, viewer, fog) : null;
}

function fogView(f: Fog | null, viewer: Actor, activeSceneId: string | null, scene: Scene | null): FogView | null {
  if (!f) return null;
  if (!isGm(viewer) && f.sceneId !== activeSceneId) return null;
  return projectFog(f, viewer, scene && scene.id === f.sceneId ? scene : null);
}

function tokenEvents(b: TokenView | null, a: TokenView | null): ServerEvent[] {
  if (!b && !a) return [];
  if (!b && a) return [{ type: "token.created", token: a }];
  if (b && !a) return [{ type: "token.deleted", tokenId: b.id }];
  const changes = diff(b as TokenView, a as TokenView);
  if (Object.keys(changes).length === 0) return [];
  return [{ type: "token.updated", tokenId: (a as TokenView).id, changes }];
}

type PropV = ReturnType<typeof projectProp>;

function propView(p: Prop | null, viewer: Actor, activeSceneId: string | null, fog: Fog | null): PropV | null {
  return p && canSeeProp(p, viewer, activeSceneId, fog) ? projectProp(p, viewer) : null;
}

function propEvents(b: PropV | null, a: PropV | null): ServerEvent[] {
  if (!b && !a) return [];
  if (!b && a) return [{ type: "prop.created", prop: a }];
  if (b && !a) return [{ type: "prop.deleted", propId: b.id }];
  return deepEqual(a, b) ? [] : [{ type: "prop.updated", prop: a as PropV }];
}

function wallEvents(b: WallView | null, a: WallView | null): ServerEvent[] {
  if (!b && !a) return [];
  if (!b && a) return [{ type: "wall.created", wall: a }];
  if (b && !a) return [{ type: "wall.deleted", wallId: b.id }];
  return deepEqual(a, b) ? [] : [{ type: "wall.updated", wall: a as WallView }];
}

function sceneEvents(b: SceneView | null, a: SceneView | null): ServerEvent[] {
  if (!b && !a) return [];
  if (!b && a) return [{ type: "scene.created", scene: a }];
  if (b && !a) return [{ type: "scene.deleted", sceneId: b.id }];
  const changes = diff(b as SceneView, a as SceneView);
  if (Object.keys(changes).length === 0) return [];
  return [{ type: "scene.updated", sceneId: (a as SceneView).id, changes }];
}

function fogEvents(sceneId: string, b: FogView | null, a: FogView | null): ServerEvent[] {
  if (deepEqual(a, b)) return [];
  return [{ type: "fog.updated", sceneId, fog: a }];
}

/**
 * Traduce un cambiamento interno negli eventi che `viewer` può ricevere.
 * Mai un evento contiene dati che `viewFor` non mostrerebbe.
 */
export function filterEventFor(change: StateChange, viewer: Actor): ServerEvent[] {
  // Già descritto dal cambiamento `visibility` della stessa scena (vedi `reducer-util.ts`): niente eventi qui.
  if (isCovered(change)) return [];
  switch (change.type) {
    // L'orologio è pubblico: lo vedono tutti.
    case "clock":
      return [{ type: "clock.changed", clock: change.after }];
    case "combat": {
      const b = projectCombat(change.before, change.tokensBefore, viewer, change.activeBefore, change.fogBefore);
      const a = projectCombat(change.after, change.tokensAfter, viewer, change.activeAfter, change.fogAfter);
      return deepEqual(a, b) ? [] : [{ type: "combat.updated", sceneId: change.sceneId, combat: a }];
    }
    case "group": {
      if (!isGm(viewer)) return [];
      const { before, after } = change;
      if (!before && after) return [{ type: "group.created", group: after }];
      if (before && !after) return [{ type: "group.deleted", groupId: before.id }];
      return after && !deepEqual(before, after) ? [{ type: "group.updated", group: after }] : [];
    }
    case "notice": {
      const n = change.notice;
      // Destinatari: il GM e, se il token è suo e lo vede, il proprietario. Gli avvisi segreti solo al GM.
      const gm = isGm(viewer);
      const t = change.token;
      const owner =
        !gm &&
        t !== null &&
        t.ownerUserId === viewer.userId &&
        canSeeToken(t, viewer, change.activeSceneId, change.fog) &&
        !(n.kind !== "turn" && n.secret);
      if (!gm && !owner) return [];
      switch (n.kind) {
        case "turn":
          return [{ type: "combat.turn", sceneId: n.sceneId, round: n.round, participantId: n.participantId, tokenId: n.tokenId }];
        case "expiring":
          return [{ type: "effect.expiring", sceneId: n.sceneId, round: n.round, tokenId: n.tokenId, effectId: n.effectId, name: n.name, remaining: n.remaining }];
        case "expired":
          return [{ type: "effect.expired", sceneId: n.sceneId, round: n.round, tokenId: n.tokenId, effectId: n.effectId, name: n.name, reason: n.reason }];
      }
      return [];
    }
    case "visibility":
      return visibilityEvents(change, viewer);
    case "light": {
      if (!isGm(viewer) || deepEqual(change.before, change.after)) return [];
      return [{ type: "light.updated", sceneId: change.sceneId, light: change.after }];
    }
    case "token": {
      const fog = change.fog ?? null;
      return tokenEvents(
        tokenView(change.before, viewer, change.activeSceneId, fog),
        tokenView(change.after, viewer, change.activeSceneId, fog),
      );
    }
    case "scene": {
      const fog = change.fog ?? null;
      const events = sceneEvents(
        sceneView(change.before, viewer, change.activeSceneId, fog),
        sceneView(change.after, viewer, change.activeSceneId, fog),
      );
      // Con la nebbia, mappa e dimensioni della scena entrano nelle tessere della vista della nebbia.
      if (fog && change.before && change.after) {
        events.push(
          ...fogEvents(
            fog.sceneId,
            fogView(fog, viewer, change.activeSceneId, change.before),
            fogView(fog, viewer, change.activeSceneId, change.after),
          ),
        );
      }
      return events;
    }
    case "activeScene": {
      const active = change.after;
      // Con la luce (M11) la nebbia effettiva del giocatore dipende dai suoi token: la stessa regola di `viewFor`.
      const base = change.fog ?? null;
      const fog = base && change.scene && change.scene.id === base.sceneId && active === base.sceneId
        ? lightedFog(base, change.light ?? null, change.scene, change.tokens, viewer)
        : base;
      const scene = change.scene && active !== null ? projectScene(change.scene, viewer, fog) : null;
      const tokens = change.tokens
        .filter((t) => canSeeToken(t, viewer, active, fog))
        .map((t) => projectToken(t, viewer));
      const walls = (change.walls ?? []).flatMap((w) => {
        const v = projectWall(w, viewer, active, fog);
        return v ? [v] : [];
      });
      const props = (change.props ?? []).flatMap((p) => {
        const v = propView(p, viewer, active, fog);
        return v ? [v] : [];
      });
      return [
        {
          type: "scene.activated",
          sceneId: active,
          scene,
          tokens,
          fog: fog && change.scene ? fogView(fog, viewer, active, change.scene) : null,
          walls,
          props,
        },
      ];
    }
    case "prop":
      return propEvents(
        propView(change.before, viewer, change.activeSceneId, change.fog),
        propView(change.after, viewer, change.activeSceneId, change.fog),
      );
    case "wall":
      return wallEvents(
        change.before ? projectWall(change.before, viewer, change.activeSceneId, change.fog) : null,
        change.after ? projectWall(change.after, viewer, change.activeSceneId, change.fog) : null,
      );
    case "fog": {
      const active = change.activeSceneId;
      const scene = change.scene;
      if (!isGm(viewer) && change.sceneId !== active) return [];
      const events: ServerEvent[] = [];
      if (scene) events.push(...sceneEvents(sceneView(scene, viewer, active, change.before), sceneView(scene, viewer, active, change.after)));
      events.push(
        ...fogEvents(change.sceneId, fogView(change.before, viewer, active, scene), fogView(change.after, viewer, active, scene)),
      );
      for (const t of change.tokens) {
        events.push(...tokenEvents(tokenView(t, viewer, active, change.before), tokenView(t, viewer, active, change.after)));
      }
      for (const w of change.walls) {
        events.push(...wallEvents(projectWall(w, viewer, active, change.before), projectWall(w, viewer, active, change.after)));
      }
      for (const p of change.props ?? []) {
        events.push(...propEvents(propView(p, viewer, active, change.before), propView(p, viewer, active, change.after)));
      }
      return events;
    }
  }
}

/** Il cambiamento è già descritto dal `visibility` della sua scena (vedi `covered` in changes.ts). */
function isCovered(change: StateChange): boolean {
  return "covered" in change && change.covered === true;
}

/** Vista di una scena per un utente, da un contesto di visibilità (M11): la stessa regola di `viewFor`. */
function visibilityView(sceneId: string, ctx: VisibilityContext, viewer: Actor) {
  const gm = isGm(viewer);
  const scene = ctx.scene && ctx.scene.id === sceneId ? ctx.scene : null;
  const active = ctx.activeSceneId;
  const base = ctx.fog && ctx.fog.sceneId === sceneId ? ctx.fog : null;
  const fog = base && scene ? lightedFog(base, ctx.light, scene, ctx.tokens, viewer) : base;
  const tokens = new Map<string, TokenView>();
  for (const t of ctx.tokens) if (canSeeToken(t, viewer, active, fog)) tokens.set(t.id, projectToken(t, viewer));
  const props = new Map<string, PropV>();
  for (const p of ctx.props) {
    const v = propView(p, viewer, active, fog);
    if (v) props.set(p.id, v);
  }
  const walls = new Map<string, WallView>();
  for (const w of ctx.walls) {
    const v = projectWall(w, viewer, active, fog);
    if (v) walls.set(w.id, v);
  }
  return {
    scene: scene ? sceneView(scene, viewer, active, fog) : null,
    fog: fog ? fogView(fog, viewer, active, scene) : null,
    tokens,
    props,
    walls,
    combat: projectCombat(ctx.combat, ctx.tokens, viewer, active, fog),
    // La luce è solo del GM: il giocatore vede il suo effetto nella nebbia (vedi `lightedFog`).
    light: gm ? ctx.light : null,
  };
}

/** Eventi di una scena con luce: differenza fra la vista di `viewer` prima e dopo il comando. */
function visibilityEvents(change: Extract<StateChange, { type: "visibility" }>, viewer: Actor): ServerEvent[] {
  const b = visibilityView(change.sceneId, change.before, viewer);
  const a = visibilityView(change.sceneId, change.after, viewer);
  const events: ServerEvent[] = [];
  events.push(...sceneEvents(b.scene, a.scene));
  events.push(...fogEvents(change.sceneId, b.fog, a.fog));
  for (const id of new Set([...b.tokens.keys(), ...a.tokens.keys()])) {
    events.push(...tokenEvents(b.tokens.get(id) ?? null, a.tokens.get(id) ?? null));
  }
  for (const id of new Set([...b.props.keys(), ...a.props.keys()])) {
    events.push(...propEvents(b.props.get(id) ?? null, a.props.get(id) ?? null));
  }
  for (const id of new Set([...b.walls.keys(), ...a.walls.keys()])) {
    events.push(...wallEvents(b.walls.get(id) ?? null, a.walls.get(id) ?? null));
  }
  if (!deepEqual(b.combat, a.combat)) events.push({ type: "combat.updated", sceneId: change.sceneId, combat: a.combat });
  if (!deepEqual(b.light, a.light)) events.push({ type: "light.updated", sceneId: change.sceneId, light: a.light as LightLayer | null });
  return events;
}

/** Comodità: filtra una lista di cambiamenti. */
export function filterEventsFor(changes: readonly StateChange[], viewer: Actor): ServerEvent[] {
  return changes.flatMap((c) => filterEventFor(c, viewer));
}
