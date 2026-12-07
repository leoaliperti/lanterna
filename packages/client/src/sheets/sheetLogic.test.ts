import { describe, expect, it } from "vitest";
import { blankDoc, damageSheet, deriveDoc, parseSheetDoc, sightSourceOf, type SheetDoc, type SheetSummary, type TokenView } from "@lanterna/shared";
import { itemFromContent, spellFromContent } from "./fromContent";
import { applySheetOp, attackFormulaOf, attackTargetOf, damageFormulaOf, formulaOf, matchesQuery, normalize, planTokenSync, rollTargetFor, sheetForToken, signed, visionFromSheet } from "./sheetLogic";

/* Dati FITTIZI: nessun contenuto di manuali. */

function hero(over: Partial<SheetDoc["sheet"]> = {}): SheetDoc {
  const d = blankDoc("Eroe di prova");
  return { ...d, sheet: { ...d.sheet, abilities: { ...d.sheet.abilities, dex: 14, wis: 12 }, skills: { perception: "proficient", stealth: "expertise" }, ...over } };
}

describe("ricerca", () => {
  it("ignora maiuscole e accenti e vuole tutte le parole", () => {
    expect(normalize("Rapidità di Mano")).toBe("rapidita di mano");
    expect(matchesQuery("rapidita", "Rapidità di mano")).toBe(true);
    expect(matchesQuery("furt per", "Furtività", "Percezione")).toBe(true);
    expect(matchesQuery("xyz", "Furtività")).toBe(false);
    expect(matchesQuery("  ", "qualsiasi")).toBe(true);
  });
});

describe("formula dei tiri", () => {
  it("modificatori e competenza dalla scheda", () => {
    const doc = hero();
    expect(formulaOf(rollTargetFor(doc, { kind: "skill", skill: "perception" }))).toBe("1d20+3");
    // Furtività con competenza: bonus pieno (competenza + Destrezza). L'esperto (doppio) è coperto nei test di shared.
    expect(formulaOf(rollTargetFor(doc, { kind: "skill", skill: "stealth" }))).toBe("1d20+6");
    expect(formulaOf(rollTargetFor(doc, { kind: "check", ability: "str" }))).toBe("1d20");
    expect(signed(-2)).toBe("−2");
  });

  it("le condizioni danno svantaggio e il fallimento automatico non si tira", () => {
    const poisoned = hero({ conditions: ["poisoned"] });
    expect(formulaOf(rollTargetFor(poisoned, { kind: "skill", skill: "perception" }))).toBe("1d20+3 dis");
    expect(formulaOf(rollTargetFor(poisoned, { kind: "attack", ability: "dex" }))).toBe("1d20+4 dis");
    const stunned = hero({ conditions: ["stunned"] });
    expect(formulaOf(rollTargetFor(stunned, { kind: "save", ability: "dex" }))).toBeNull();
  });

  it("l'esaurimento riduce i tiri di 2 per livello", () => {
    expect(formulaOf(rollTargetFor(hero({ exhaustion: 2 }), { kind: "skill", skill: "perception" }))).toBe("1d20-1");
  });
});

describe("operazioni sul documento", () => {
  it("il danno passa dal motore e si copia solo ciò che cambia", () => {
    const base = parseSheetDoc({ ...hero(), extras: { inventory: [{ id: "a", name: "Zaino", weight: 5 }] } });
    const next = applySheetOp(base, (s, c) => damageSheet(s, c, 5));
    expect(next.sheet.hp.current).toBe(3);
    // Il peso risolto dal motore non finisce nei dati salvati.
    expect(next.sheet.carriedWeight).toBeUndefined();
    expect(next.extras).toEqual(base.extras);
    expect(deriveDoc(next).hpMax).toBe(8);
  });
});

describe("dalla libreria", () => {
  it("riconosce solo i campi noti e limita i valori", () => {
    const spell = spellFromContent({ id: "c1", name: "Scintilla di prova", data: { level: 14, text: "Testo inventato." } });
    expect(spell).toMatchObject({ name: "Scintilla di prova", level: 9, notes: "Testo inventato.", contentId: "c1" });
    const item = itemFromContent({ id: "c2", name: "Corazza di prova", data: { weight: 20, armor: { category: "medium", baseAc: 14 } } });
    expect(item.armor).toEqual({ category: "medium", baseAc: 14 });
    expect(item.weight).toBe(20);
    expect(itemFromContent({ id: "c3", name: "x", data: { armor: { category: "boh" } } }).armor).toBeUndefined();
    expect(() => parseSheetDoc({ ...blankDoc(), extras: { inventory: [item], spells: [spell] } })).not.toThrow();
  });
});

describe("sincronizzazione scheda -> token", () => {
  const sheet = (over: Partial<SheetSummary> = {}): SheetSummary => ({
    id: "s1",
    campaignId: "c1",
    kind: "pc",
    name: "Eroe",
    damageResponse: { resistances: [], immunities: [], vulnerabilities: [] },
    ownerUserId: "luca",
    tokenId: "t1",
    version: 1,
    updatedAt: "2026-01-01T00:00:00.000Z",
    level: 1,
    speed: 30,
    initiative: 0,
    dead: false,
    hp: { current: 8, max: 8, temp: 0 },
    conditions: [],
    exhaustion: 0,
    darkvision: 0,
    ...over
  });
  const token = (over: Partial<TokenView> = {}) =>
    ({ id: "t1", conditions: [{ id: "custom", name: "Benedetto" }], health: { current: 8, max: 8, temp: 0 }, speed: 30, ...over }) as TokenView;

  it("la barra del token viene riallineata alla scheda, anche alla prima osservazione", () => {
    const r = planTokenSync([sheet({ hp: { current: 2, max: 8, temp: 0 } })], [token()]);
    expect(r).toHaveLength(1);
    expect(r[0]!.patch.health).toEqual({ current: 2, max: 8, temp: 0 });
  });

  it("un cambio di PF o condizioni copia PF e condizioni 5e e conserva quelle personalizzate", () => {
    const r = planTokenSync([sheet({ hp: { current: 3, max: 8, temp: 2 }, conditions: ["poisoned"] })], [token()]);
    expect(r).toHaveLength(1);
    expect(r[0]!.patch.health).toEqual({ current: 3, max: 8, temp: 2 });
    // La condizione personalizzata del token resta; quella 5e arriva dalla scheda.
    expect(r[0]!.patch.conditions!.map((c) => c.id)).toEqual(["custom", "poisoned"]);
  });

  it("se la barra del token è stata cambiata a mano la scheda la riporta al suo valore", () => {
    const r = planTokenSync([sheet({ hp: { current: 3, max: 8, temp: 0 } })], [token({ health: { current: 7, max: 8, temp: 0 } })]);
    expect(r).toHaveLength(1);
    expect(r[0]!.patch.health).toEqual({ current: 3, max: 8, temp: 0 });
  });

  it("se token e scheda coincidono non si scrive nulla", () => {
    expect(planTokenSync([sheet({ hp: { current: 8, max: 8, temp: 0 } })], [token({ health: { current: 8, max: 8, temp: 0 } })])).toEqual([]);
  });

  it("la scurovisione della scheda arriva alla vista del token e lascia il resto della vista", () => {
    const r = planTokenSync([sheet({ darkvision: 60 })], [token({ vision: { range: 30, darkvision: 0, bright: 5, dim: 5 } })]);
    expect(r).toHaveLength(1);
    expect(r[0]!.patch.vision).toEqual({ range: 30, darkvision: 60, bright: 5, dim: 5 });
    // Una volta allineato non si riscrive più.
    expect(planTokenSync([sheet({ darkvision: 60 })], [token({ vision: r[0]!.patch.vision })])).toEqual([]);
  });

  it("un token senza vista riceve una vista solo se la scheda ha scurovisione", () => {
    expect(planTokenSync([sheet({ darkvision: 0 })], [token({ vision: null })])).toEqual([]);
    const r = planTokenSync([sheet({ darkvision: 120 })], [token({ vision: null })]);
    expect(r[0]!.patch.vision).toEqual({ range: null, darkvision: 120, bright: 0, dim: 0 });
  });

  it("senza scheda collegata la vista del token resta quella impostata a mano", () => {
    const vision = { range: null, darkvision: 10, bright: 0, dim: 0 };
    expect(planTokenSync([sheet({ tokenId: null, darkvision: 60 })], [token({ vision })])).toEqual([]);
    expect(planTokenSync([sheet({ tokenId: "assente", darkvision: 60 })], [token({ vision })])).toEqual([]);
  });

  it("la luce usa la scurovisione copiata dalla scheda", () => {
    const [update] = planTokenSync([sheet({ darkvision: 60 })], [token({ x: 100, y: 200, vision: null })]);
    const moved = { x: 100, y: 200, vision: update!.patch.vision };
    // 10 pixel per piede: 60 piedi di scurovisione = 600 pixel.
    expect(sightSourceOf(moved, 10)).toEqual({ x: 100, y: 200, radius: 600 });
    expect(visionFromSheet(null, 0)).toBeNull();
  });

  it("un token senza barra la riceve subito; senza token o senza legame non si fa nulla", () => {
    expect(planTokenSync([sheet()], [token({ health: null })])).toHaveLength(1);
    expect(planTokenSync([sheet({ tokenId: null })], [token({ health: null })])).toEqual([]);
    expect(planTokenSync([sheet({ tokenId: "assente" })], [token({ health: null })])).toEqual([]);
  });
});

describe("tiri di arma e scelta della scheda", () => {
  const att = { ability: "str" as const, proficient: true, bonus: 1 };
  it("formula d'attacco e di danno", () => {
    const doc = blankDoc("Prova");
    expect(attackFormulaOf(doc, att)).toMatch(/^1d20[+-]\d+$/);
    expect(attackTargetOf(att)).toEqual({ kind: "attack", ability: "str", proficient: true, bonus: 1 });
    expect(damageFormulaOf({ damage: " 1d8+3 " })).toBe("1d8+3");
    expect(damageFormulaOf({ damage: "  " })).toBeNull();
  });
  it("sheetForToken: GM per legame, giocatore solo le proprie schede sul proprio token", () => {
    const s = (id: string, over: object) => ({ id, kind: "pc", name: "Eroe", ownerUserId: "luca", ...over }) as never;
    const sheets = [s("a", { tokenId: "t1" }), s("b", { ownerUserId: "marco", name: "Altro" })];
    const tok = { id: "t1", name: "Eroe", ownerUserId: "luca" };
    expect(sheetForToken(tok, sheets, { userId: "gm", isGm: true })?.id).toBe("a");
    expect(sheetForToken(tok, [s("b", { ownerUserId: "marco" })], { userId: "luca", isGm: false })).toBeNull();
    expect(sheetForToken(tok, sheets, { userId: "luca", isGm: false })?.id).toBe("a");
    expect(sheetForToken({ ...tok, ownerUserId: "marco" }, sheets, { userId: "luca", isGm: false })).toBeNull();
  });
});
