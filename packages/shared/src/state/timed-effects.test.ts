import { describe, expect, it } from "vitest";
import type { Command } from "./commands.js";
import { addMinutes, hasEnded, minutesOf } from "./effect-time.js";
import { GM, MAIN, P1, baseState, deepFreeze } from "./fixtures.test-utils.js";
import { createHistory, execute, undo } from "./history.js";
import { applyCommand } from "./reducer.js";
import type { CampaignState } from "./schema.js";

const effectInput = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  name: `Effetto ${id}`,
  condition: null,
  remaining: null,
  timing: "end",
  turnOf: null,
  secret: false,
  ...over,
});

/** Un token del giocatore p1 nella scena MAIN, orologio al giorno 2 alle 8:00. */
function world(over: Partial<CampaignState> = {}): CampaignState {
  const s = baseState();
  return deepFreeze({
    ...s,
    clock: { day: 2, minute: 8 * 60 },
    tokens: s.tokens.map((t) => (t.id === "tok-p1" ? { ...t, ownerUserId: "p1" } : t)),
    ...over,
  });
}

const apply = (s: CampaignState, cmd: Command | Record<string, unknown>, actor = GM) => applyCommand(s, cmd, actor);

describe("tempo di gioco", () => {
  it("addMinutes passa di giorno da solo", () => {
    expect(addMinutes({ day: 1, minute: 23 * 60 + 50 }, 20)).toEqual({ day: 2, minute: 10 });
    expect(addMinutes({ day: 3, minute: 0 }, 0)).toEqual({ day: 3, minute: 0 });
    expect(minutesOf({ day: 2, minute: 0 })).toBe(1440);
  });

  it("un effetto è finito dal momento della scadenza in poi, non prima", () => {
    const until = { day: 2, minute: 8 * 60 + 10 };
    expect(hasEnded(until, { day: 2, minute: 8 * 60 + 9 })).toBe(false);
    expect(hasEnded(until, until)).toBe(true);
    expect(hasEnded(until, { day: 3, minute: 0 })).toBe(true);
  });
});

describe("effetti fuori dal combattimento", () => {
  it("la durata in minuti diventa una scadenza sull'orologio della campagna, senza salvare i minuti", () => {
    const r = apply(world(), { type: "effect.add", tokenId: "tok-p1", effect: effectInput("e1", { minutes: 30 }) });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const e = r.state.tokens.find((t) => t.id === "tok-p1")!.effects![0]!;
    expect(e.until).toEqual({ day: 2, minute: 8 * 60 + 30 });
    expect(e).not.toHaveProperty("minutes");
    expect(e.remaining).toBeNull();
  });

  it("senza durata l'effetto resta finché non lo si toglie", () => {
    const r = apply(world(), { type: "effect.add", tokenId: "tok-p1", effect: effectInput("e1") });
    expect(r.ok).toBe(true);
  });

  it("alla scadenza sull'orologio l'effetto esce e con lui la condizione che aveva aggiunto", () => {
    let s = world();
    const add = apply(s, {
      type: "effect.add",
      tokenId: "tok-p1",
      effect: effectInput("e1", { minutes: 10, condition: { id: "prone", name: "Prono" } }),
    });
    if (!add.ok) throw new Error("add");
    s = add.state;
    expect(s.tokens.find((t) => t.id === "tok-p1")!.conditions.map((c) => c.id)).toContain("prone");

    const early = apply(s, { type: "clock.set", day: 2, minute: 8 * 60 + 9 });
    if (!early.ok) throw new Error("early");
    expect(early.state.tokens.find((t) => t.id === "tok-p1")!.effects).toHaveLength(1);

    const late = apply(early.state, { type: "clock.set", day: 2, minute: 8 * 60 + 10 });
    if (!late.ok) throw new Error("late");
    const after = late.state.tokens.find((t) => t.id === "tok-p1")!;
    expect(after.effects ?? []).toHaveLength(0);
    expect(after.conditions.map((c) => c.id)).not.toContain("prone");
  });

  it("annullare il cambio d'orario riporta l'effetto", () => {
    const add = apply(world(), { type: "effect.add", tokenId: "tok-p1", effect: effectInput("e1", { minutes: 10 }) });
    if (!add.ok) throw new Error("add");
    const h = execute(add.state, createHistory(), { type: "clock.set", day: 3, minute: 0 }, GM);
    if (!h.ok) throw new Error("execute");
    expect(h.state.tokens.find((t) => t.id === "tok-p1")!.effects ?? []).toHaveLength(0);
    const u = undo(h.state, h.history, GM);
    if (!u.ok) throw new Error("undo");
    expect(u.state.tokens.find((t) => t.id === "tok-p1")!.effects).toHaveLength(1);
    expect(u.state.clock).toEqual({ day: 2, minute: 8 * 60 });
  });
});

describe("effetti in combattimento", () => {
  function inCombat(): CampaignState {
    const added = apply(world(), { type: "combat.add", sceneId: MAIN, participant: { id: "pa", tokenId: "tok-p1", name: null, initiative: 15, hidden: false, hideInitiative: false } });
    if (!added.ok) throw new Error("combat.add");
    const started = apply(added.state, { type: "combat.start", sceneId: MAIN });
    if (!started.ok) throw new Error("combat.start");
    return started.state;
  }

  it("la durata si conta in round, non in minuti", () => {
    const r = apply(inCombat(), { type: "effect.add", tokenId: "tok-p1", effect: effectInput("e1", { minutes: 10 }) });
    expect(r).toMatchObject({ ok: false, error: { code: "INVALID" } });
    const ok = apply(inCombat(), { type: "effect.add", tokenId: "tok-p1", effect: effectInput("e2", { remaining: 2 }) });
    expect(ok.ok).toBe(true);
  });
});

describe("chi può cambiare le condizioni", () => {
  it("il giocatore proprietario non cambia le condizioni del suo token", () => {
    const r = apply(world(), { type: "token.update", tokenId: "tok-p1", patch: { conditions: [{ id: "prone", name: "Prono" }] } }, P1);
    expect(r).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
  });

  it("il giocatore non aggiunge condizioni con un gruppo di azioni", () => {
    const r = apply(
      world(),
      { type: "group.apply", target: { kind: "tokens", tokenIds: ["tok-p1"] }, action: { kind: "addCondition", condition: { id: "prone", name: "Prono" } } },
      P1,
    );
    expect(r).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
  });

  it("il giocatore può ancora spostare il proprio token con un gruppo di azioni", () => {
    const r = apply(world(), { type: "group.apply", target: { kind: "tokens", tokenIds: ["tok-p1"] }, action: { kind: "move", dx: 1, dy: 0 } }, P1);
    expect(r.ok).toBe(true);
  });

  it("il giocatore non aggiunge né toglie effetti", () => {
    const add = apply(world(), { type: "effect.add", tokenId: "tok-p1", effect: effectInput("e1") }, P1);
    expect(add).toMatchObject({ ok: false, error: { code: "FORBIDDEN" } });
  });
});
