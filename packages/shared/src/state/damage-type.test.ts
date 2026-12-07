import { describe, expect, it } from "vitest";
import { damagePatch } from "./combat-ops.js";
import type { Token } from "./schema.js";
import { GroupActionSchema } from "./combat.js";

function tokenWith(extra: Partial<Token> = {}): Token {
  return {
    id: "t1",
    sceneId: "s1",
    name: "Guerriero",
    imageUrl: null,
    x: 0,
    y: 0,
    size: 1,
    rotation: 0,
    ownerUserId: null,
    kind: "npc",
    hidden: false,
    conditions: [],
    health: { current: 10, max: 10, temp: 0 },
    gmNotes: "",
    ...extra,
  } as Token;
}

describe("danno con tipo sul token collegato", () => {
  const resist = { resistances: [{ type: "fire" as const, nonmagical: false }], immunities: [], vulnerabilities: [] };
  it("senza tipo il danno e intero", () => {
    expect(damagePatch(tokenWith({ damageResponse: resist }), 6)?.health?.current).toBe(4);
  });
  it("resistenza al tipo: meta per difetto", () => {
    expect(damagePatch(tokenWith({ damageResponse: resist }), 7, false, { type: "fire" })?.health?.current).toBe(7);
  });
  it("immunita: nessun cambiamento", () => {
    const t = tokenWith({ damageResponse: { resistances: [], immunities: [{ type: "poison", nonmagical: false }], vulnerabilities: [] } });
    expect(damagePatch(t, 9, false, { type: "poison" })).toBeNull();
  });
  it("vulnerabilita: danno doppio", () => {
    const t = tokenWith({ damageResponse: { resistances: [], immunities: [], vulnerabilities: [{ type: "cold", nonmagical: false }] } });
    expect(damagePatch(t, 3, false, { type: "cold" })?.health?.current).toBe(4);
  });
  it("il contundente non magico non ferisce meno un colpo magico", () => {
    const t = tokenWith({ damageResponse: { resistances: [{ type: "bludgeoning", nonmagical: true }], immunities: [], vulnerabilities: [] } });
    expect(damagePatch(t, 8, false, { type: "bludgeoning", magical: true })?.health?.current).toBe(2);
    expect(damagePatch(t, 8, false, { type: "bludgeoning" })?.health?.current).toBe(6);
  });
  it("l'azione di gruppo accetta tipo e magico (facoltativi)", () => {
    expect(GroupActionSchema.safeParse({ kind: "damage", amount: 3, damageType: "slashing", magical: true }).success).toBe(true);
    expect(GroupActionSchema.safeParse({ kind: "damage", amount: 3, damageType: "magia" }).success).toBe(false);
  });
});
