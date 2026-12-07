import { describe, expect, it } from "vitest";
import { GM, MAIN, P1, P2, baseState, token } from "./fixtures.test-utils.js";
import { applyCommand } from "./reducer.js";
import type { Actor, CampaignState } from "./schema.js";

const apply = (s: CampaignState, cmd: Record<string, unknown>, actor: Actor = GM): CampaignState => {
  const r = applyCommand(s, cmd, actor);
  if (!r.ok) throw new Error(`${String(cmd.type)}: ${r.error.code} ${r.error.message}`);
  return r.state;
};

const entry = (id: string, tokenId: string) => ({ id, tokenId, name: null, initiative: null, hidden: false, hideInitiative: false });

function world(): CampaignState {
  let s = baseState();
  s = {
    ...s,
    tokens: [...s.tokens, token("tok-p1", { kind: "pc", ownerUserId: P1.userId }), token("tok-p2", { kind: "pc", ownerUserId: P2.userId })],
  };
  s = apply(s, { type: "combat.add", sceneId: MAIN, participant: entry("pa", "tok-p1") });
  s = apply(s, { type: "combat.add", sceneId: MAIN, participant: entry("pb", "tok-p2") });
  // Il combattimento parte PRIMA del tiro: nessuna iniziativa ancora.
  s = apply(s, { type: "combat.start", sceneId: MAIN });
  return s;
}

const roll = (s: CampaignState, actor: Actor, participantId: string, initiative: number) =>
  applyCommand(s, { type: "combat.setInitiative", sceneId: MAIN, values: [{ participantId, initiative }] }, actor);
const rolled = (s: CampaignState, actor: Actor, participantId: string, initiative: number): CampaignState => apply(s, { type: "combat.setInitiative", sceneId: MAIN, values: [{ participantId, initiative }] }, actor);

describe("iniziativa: il giocatore tira la propria, una volta", () => {
  it("il combattimento si avvia senza iniziative", () => {
    const s = world();
    expect(s.combats?.[0]?.started).toBe(true);
    expect(s.combats?.[0]?.participants.every((p) => p.initiative === null)).toBe(true);
  });

  it("il proprietario tira per il proprio token", () => {
    const s = rolled(world(), P1, "pa", 14);
    expect(s.combats?.[0]?.participants.find((p) => p.id === "pa")?.initiative).toBe(14);
  });

  it("non tira per il token di un altro giocatore", () => {
    const r = roll(world(), P1, "pb", 14);
    expect(r.ok).toBe(false);
  });

  it("una volta tirata l'iniziativa resta: il giocatore non la cambia", () => {
    const s = rolled(world(), P1, "pa", 14);
    const again = roll(s, P1, "pa", 20);
    expect(again.ok).toBe(false);
    expect(s.combats?.[0]?.participants.find((p) => p.id === "pa")?.initiative).toBe(14);
  });

  it("il GM può sempre cambiarla (anche rifacendo il tiro)", () => {
    const s = rolled(world(), P1, "pa", 14);
    const after = apply(s, { type: "combat.setInitiative", sceneId: MAIN, values: [{ participantId: "pa", initiative: 3 }] }, GM);
    expect(after.combats?.[0]?.participants.find((p) => p.id === "pa")?.initiative).toBe(3);
  });

  it("un giocatore non tira per più token in un colpo se uno non è suo", () => {
    const r = applyCommand(world(), { type: "combat.setInitiative", sceneId: MAIN, values: [{ participantId: "pa", initiative: 10 }, { participantId: "pb", initiative: 10 }] }, P1);
    expect(r.ok).toBe(false);
  });
});
