import { describe, expect, it } from "vitest";
import { describeAction, groupAction, type ActionDraft } from "./selectionLogic";
import { planTokenSync } from "../sheets/sheetLogic";
import { blankDoc, snapshotOf, type SheetSummary, type TokenView } from "@lanterna/shared";

const base: ActionDraft = {
  kind: "damage",
  amount: "7",
  critical: false,
  conditionId: "",
  removeCondition: false,
  effect: { name: "", conditionId: null, duration: "", timing: "end", anchorTokenId: null, secret: false } as ActionDraft["effect"],
  dx: "0",
  dy: "0",
};

describe("danno con tipo nel client", () => {
  it("senza tipo l'azione resta quella di prima", () => {
    expect(groupAction(base, "e", 70)).toEqual({ kind: "damage", amount: 7 });
  });
  it("con tipo e magico (solo fisici)", () => {
    expect(groupAction({ ...base, damageType: "slashing", magical: true }, "e", 70)).toEqual({
      kind: "damage",
      amount: 7,
      damageType: "slashing",
      magical: true,
    });
    expect(groupAction({ ...base, damageType: "fire", magical: true }, "e", 70)).toEqual({ kind: "damage", amount: 7, damageType: "fire", magical: true });
  });
  it("la conferma nomina il tipo", () => {
    expect(describeAction({ ...base, damageType: "fire" }, 2)).toBe("Danno 7 fuoco a 2 token");
    expect(describeAction({ ...base, damageType: "bludgeoning", magical: false }, 1)).toBe("Danno 7 contundente a 1 token");
  });
});

describe("sincronizzazione della resistenza sul token", () => {
  const sheet = (over: Partial<SheetSummary> = {}): SheetSummary => {
    const doc = blankDoc("Eroe");
    const withDamage = { ...doc, sheet: { ...doc.sheet, damageResponse: { resistances: [{ type: "fire" as const, nonmagical: false }], immunities: [], vulnerabilities: [] } } };
    return {
      id: "s1",
      campaignId: "c1",
      kind: "pc",
      name: "Eroe",
      ownerUserId: null,
      tokenId: "t1",
      version: 1,
      updatedAt: "2026-01-01T00:00:00.000Z",
      ...snapshotOf(withDamage),
      ...over,
    };
  };
  const token = (over: Partial<TokenView> = {}): TokenView =>
    ({
      id: "t1",
      sceneId: "sc",
      name: "Eroe",
      imageUrl: null,
      x: 0,
      y: 0,
      size: 1,
      rotation: 0,
      ownerUserId: null,
      kind: "pc",
      hidden: false,
      conditions: [],
      health: { current: 10, max: 10, temp: 0 },
      speed: 30,
      ...over,
    }) as TokenView;

  it("copia le resistenze della scheda sul token che non le ha", () => {
    const u = planTokenSync([sheet({ hp: { current: 10, max: 10, temp: 0 } })], [token()]);
    expect(u).toHaveLength(1);
    expect(u[0]?.patch.damageResponse?.resistances).toEqual([{ type: "fire", nonmagical: false }]);
  });
  it("se sono gia uguali non scrive nulla", () => {
    const s = sheet();
    const t = token({ damageResponse: s.damageResponse, health: { current: s.hp.current, max: s.hp.max, temp: s.hp.temp }, speed: s.speed });
    expect(planTokenSync([s], [t])).toEqual([]);
  });
});
