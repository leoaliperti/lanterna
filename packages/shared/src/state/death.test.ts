import { describe, expect, it } from "vitest";
import { GM, MAIN, baseState, token } from "./fixtures.test-utils.js";
import { applyCommand } from "./reducer.js";
import { DEAD_CONDITION } from "./combat.js";
import type { CampaignState } from "./schema.js";

const ok = (s: CampaignState, cmd: Record<string, unknown>) => {
  const r = applyCommand(s, cmd, GM);
  if (!r.ok) throw new Error(`${String(cmd.type)}: ${r.error.code} ${r.error.message}`);
  return r;
};

const dead = { id: DEAD_CONDITION.id, name: DEAD_CONDITION.name };

function withCombat(): CampaignState {
  let s = baseState();
  s = { ...s, tokens: [...s.tokens, token("tok-a", { health: { current: 7, max: 10, temp: 0 } }), token("tok-b", { kind: "monster" })] };
  s = ok(s, { type: "combat.add", sceneId: MAIN, participant: { id: "pa", tokenId: "tok-a", name: null, initiative: 12, hidden: false, hideInitiative: false } }).state;
  s = ok(s, { type: "combat.add", sceneId: MAIN, participant: { id: "pb", tokenId: "tok-b", name: null, initiative: 8, hidden: false, hideInitiative: false } }).state;
  return ok(s, { type: "combat.start", sceneId: MAIN }).state;
}

describe("morto come flag", () => {
  it("la condizione Morto azzera i PF e ricorda quelli di prima", () => {
    let s = withCombat();
    s = ok(s, { type: "token.update", tokenId: "tok-a", patch: { conditions: [dead] } }).state;
    const t = s.tokens.find((x) => x.id === "tok-a")!;
    expect(t.health?.current).toBe(0);
    expect(t.deathHp).toBe(7);
  });

  it("rimuovere Morto ripristina i PF precedenti", () => {
    let s = withCombat();
    s = ok(s, { type: "token.update", tokenId: "tok-a", patch: { conditions: [dead] } }).state;
    s = ok(s, { type: "token.update", tokenId: "tok-a", patch: { conditions: [] } }).state;
    const t = s.tokens.find((x) => x.id === "tok-a")!;
    expect(t.health?.current).toBe(7);
    expect(t.deathHp).toBeUndefined();
  });

  it("un token morto esce dall'ordine di iniziativa", () => {
    let s = withCombat();
    s = ok(s, { type: "token.update", tokenId: "tok-a", patch: { conditions: [dead] } }).state;
    const participants = s.combats?.[0]?.participants.map((p) => p.tokenId) ?? [];
    expect(participants).toEqual(["tok-b"]);
  });

  it("tornando in vita con il combattimento attivo rientra senza iniziativa", () => {
    let s = withCombat();
    s = ok(s, { type: "token.update", tokenId: "tok-a", patch: { conditions: [dead] } }).state;
    s = ok(s, { type: "token.update", tokenId: "tok-a", patch: { conditions: [] } }).state;
    const p = s.combats?.[0]?.participants.find((x) => x.tokenId === "tok-a");
    expect(p).toBeDefined();
    expect(p?.initiative).toBeNull();
  });

  it("annulla riporta PF e iniziativa com'erano", () => {
    const before = withCombat();
    const r = ok(before, { type: "token.update", tokenId: "tok-a", patch: { conditions: [dead] } });
    expect(r.inverse.length).toBeGreaterThan(0);
    let s = r.state;
    for (const cmd of r.inverse) s = ok(s, cmd as unknown as Record<string, unknown>).state;
    const t = s.tokens.find((x) => x.id === "tok-a")!;
    expect(t.health?.current).toBe(7);
    expect(s.combats?.[0]?.participants.map((p) => p.tokenId)).toEqual(["tok-a", "tok-b"]);
  });
});
