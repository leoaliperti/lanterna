import { describe, expect, it } from "vitest";
import { adjustDamage, DamageEntrySchema, DamageResponseSchema, entryCovers, isDamageType } from "./damage.js";
import { attackFromWeapon, blankDoc, parseSheetDoc, resolveAttack, sheetAttackSchema, sheetSpellSchema, snapshotOf } from "./doc.js";
import { damageSheet } from "./ops.js";
import { parseCharacterSheet, derive, skillProficiency } from "./sheet.js";
import { weaponDefSchema, WEAPON_PROPERTIES, hasWeaponProperty } from "./weapons.js";
import { spellStatsSchema, SPELL_SCHOOLS } from "./spells.js";
import { proficiencyBonus } from "./abilities.js";

const r = (over: Partial<{ resistances: unknown[]; immunities: unknown[]; vulnerabilities: unknown[] }>) =>
  DamageResponseSchema.parse(over);

describe("tipi di danno", () => {
  it("riconosce i 13 tipi e rifiuta gli altri", () => {
    expect(isDamageType("fire")).toBe(true);
    expect(isDamageType("thunder")).toBe(true);
    expect(isDamageType("fuoco")).toBe(false);
  });
  it("le voci non magiche valgono solo per i danni fisici", () => {
    expect(DamageEntrySchema.safeParse({ type: "slashing", nonmagical: true }).success).toBe(true);
    expect(DamageEntrySchema.safeParse({ type: "fire", nonmagical: true }).success).toBe(false);
  });
});

describe("copertura di una voce", () => {
  it("una voce generica copre ogni danno di quel tipo", () => {
    const e = { type: "piercing" as const, nonmagical: false };
    expect(entryCovers(e, { type: "piercing" })).toBe(true);
    expect(entryCovers(e, { type: "piercing", magical: true })).toBe(true);
    expect(entryCovers(e, { type: "slashing" })).toBe(false);
  });
  it("una voce non magica copre solo il danno non magico", () => {
    const e = { type: "bludgeoning" as const, nonmagical: true };
    expect(entryCovers(e, { type: "bludgeoning" })).toBe(true);
    expect(entryCovers(e, { type: "bludgeoning", magical: true })).toBe(false);
  });
});

describe("adjustDamage", () => {
  const fire = { type: "fire" as const };
  it("senza danno o senza risposta non cambia nulla", () => {
    expect(adjustDamage(7, undefined, r({ resistances: [{ type: "fire" }] }))).toEqual({ amount: 7, modifier: "normal" });
    expect(adjustDamage(7, fire, undefined)).toEqual({ amount: 7, modifier: "normal" });
  });
  it("resistenza: meta arrotondata per difetto", () => {
    expect(adjustDamage(7, fire, r({ resistances: [{ type: "fire" }] }))).toEqual({ amount: 3, modifier: "resistant" });
    expect(adjustDamage(8, fire, r({ resistances: [{ type: "fire" }] })).amount).toBe(4);
  });
  it("immunita: danno zero", () => {
    expect(adjustDamage(20, fire, r({ immunities: [{ type: "fire" }] }))).toEqual({ amount: 0, modifier: "immune" });
  });
  it("vulnerabilita: danno doppio", () => {
    expect(adjustDamage(5, fire, r({ vulnerabilities: [{ type: "fire" }] }))).toEqual({ amount: 10, modifier: "vulnerable" });
  });
  it("resistenza e vulnerabilita allo stesso tipo si annullano", () => {
    expect(adjustDamage(5, fire, r({ resistances: [{ type: "fire" }], vulnerabilities: [{ type: "fire" }] }))).toEqual({ amount: 5, modifier: "normal" });
  });
  it("l'immunita batte la resistenza", () => {
    expect(adjustDamage(5, fire, r({ resistances: [{ type: "fire" }], immunities: [{ type: "fire" }] })).amount).toBe(0);
  });
  it("piu voci dello stesso tipo contano come una", () => {
    expect(adjustDamage(8, fire, r({ resistances: [{ type: "fire" }, { type: "fire" }] })).amount).toBe(4);
  });
  it("resistenza non magica al contundente: il colpo magico passa intero", () => {
    const res = r({ resistances: [{ type: "bludgeoning", nonmagical: true }] });
    expect(adjustDamage(9, { type: "bludgeoning" }, res).amount).toBe(4);
    expect(adjustDamage(9, { type: "bludgeoning", magical: true }, res)).toEqual({ amount: 9, modifier: "normal" });
  });
  it("danno negativo o frazionario non produce valori strani", () => {
    expect(adjustDamage(-3, fire, r({ vulnerabilities: [{ type: "fire" }] })).amount).toBe(0);
  });
});

describe("scheda: resistenze e danno del GM", () => {
  const base = parseCharacterSheet({
    name: "Test",
    abilities: { str: 10, dex: 10, con: 12, int: 10, wis: 10, cha: 10 },
    classes: [{ id: "c", level: 1, hitDie: 10 }],
    hp: { current: 11 },
    damageResponse: { resistances: [{ type: "cold" }], immunities: [], vulnerabilities: [] },
  });
  it("damageSheet applica la resistenza della scheda", () => {
    const s = damageSheet(base, undefined, 6, { damage: { type: "cold" } });
    expect(s.hp.current).toBe(8);
  });
  it("senza tipo il danno e intero", () => {
    expect(damageSheet(base, undefined, 6).hp.current).toBe(5);
  });
  it("lo snapshot porta le resistenze", () => {
    const doc = blankDoc("x");
    expect(snapshotOf(doc).damageResponse).toEqual({ resistances: [], immunities: [], vulnerabilities: [] });
  });
});

describe("bonus di competenza", () => {
  it("dal livello (PG e PNG), tabella 2024", () => {
    expect([1, 4, 5, 8, 9, 12, 13, 16, 17, 20].map(proficiencyBonus)).toEqual([2, 2, 3, 3, 4, 4, 5, 5, 6, 6]);
  });
  it("lo statblock puo fissarlo a mano", () => {
    const sheet = parseCharacterSheet({
      abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 },
      classes: [{ id: "mostro", level: 1, hitDie: 8 }],
      proficiencyOverride: 4,
    });
    expect(derive(sheet).proficiencyBonus).toBe(4);
    expect(derive({ ...sheet, proficiencyOverride: undefined }).proficiencyBonus).toBe(2);
  });
  it("competenza ed esperto: bonus pieno e doppio", () => {
    const sheet = parseCharacterSheet({
      abilities: { str: 10, dex: 16, con: 10, int: 10, wis: 10, cha: 10 },
      classes: [{ id: "c", level: 5, hitDie: 8 }],
      skills: { stealth: "expertise", acrobatics: "proficient" },
    });
    const d = derive(sheet);
    expect(d.skills.stealth.bonus).toBe(3 + 6);
    expect(d.skills.acrobatics.bonus).toBe(3 + 3);
    expect(skillProficiency("half")).toBe("proficient");
    expect(skillProficiency(undefined)).toBe("none");
  });
});

describe("armi e attacchi", () => {
  const sword = weaponDefSchema.parse({
    category: "martial",
    kind: "melee",
    ability: "str",
    damage: "1d8",
    damageType: "slashing",
    properties: ["Versatile"],
    versatileDamage: "1d10",
  });
  it("le proprieta hanno i nomi inglesi delle regole", () => {
    expect(WEAPON_PROPERTIES).toEqual(
      expect.arrayContaining(["Ammunition", "Finesse", "Heavy", "Light", "Loading", "Range", "Reach", "Thrown", "Two-Handed", "Versatile", "Mastery"]),
    );
    expect(hasWeaponProperty(sword, "Versatile")).toBe(true);
    expect(hasWeaponProperty(sword, "Finesse")).toBe(false);
  });
  it("l'attacco collegato legge l'arma: modificarla aggiorna l'attacco", () => {
    const doc = parseSheetDoc({
      sheet: { abilities: { str: 14, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, classes: [{ id: "c", level: 1, hitDie: 10 }] },
      extras: { inventory: [{ id: "w1", name: "Spada", weapon: sword }] },
    });
    const atk = attackFromWeapon(doc.extras.inventory[0]!, "a1");
    const withAtk = { ...doc, extras: { ...doc.extras, attacks: [atk] } };
    expect(resolveAttack(withAtk, atk)).toMatchObject({ name: "Spada", damage: "1d8", damageType: "slashing", fromWeapon: true });
    const edited = { ...withAtk, extras: { ...withAtk.extras, inventory: [{ ...doc.extras.inventory[0]!, weapon: { ...sword, damage: "2d6", magical: true, attackBonus: 1 } }] } };
    expect(resolveAttack(edited, atk)).toMatchObject({ damage: "2d6", magical: true, bonus: 1 });
  });
  it("se l'arma sparisce l'attacco resta con i valori copiati", () => {
    const atk = sheetAttackSchema.parse({ id: "a1", name: "Spada", ability: "str", damage: "1d8", damageType: "slashing", weaponId: "gone" });
    const doc = blankDoc("x");
    expect(resolveAttack(doc, atk)).toMatchObject({ name: "Spada", damage: "1d8", fromWeapon: false });
  });
  it("il tipo di danno dell'attacco e un tipo valido o vuoto", () => {
    expect(sheetAttackSchema.safeParse({ id: "a", name: "x", ability: "str", damageType: "fuoco" }).success).toBe(false);
    expect(sheetAttackSchema.safeParse({ id: "a", name: "x", ability: "str", damageType: "" }).success).toBe(true);
  });
});

describe("incantesimi", () => {
  it("le categorie hanno valori di default e scuole ammesse", () => {
    const s = spellStatsSchema.parse({ school: "evocation", components: { verbal: true, material: true, materialText: "una pietra" }, area: { shape: "cone", size: "15 ft" } });
    expect(s.concentration).toBe(false);
    expect(s.resolution).toBe("none");
    expect(SPELL_SCHOOLS).toContain("evocation");
    expect(spellStatsSchema.safeParse({ school: "magia" }).success).toBe(false);
  });
  it("uno incantesimo vecchio resta valido nella scheda", () => {
    const old = sheetSpellSchema.safeParse({ id: "s1", name: "Dardo", level: 1 });
    expect(old.success).toBe(true);
    expect(old.success && old.data.classes).toEqual([]);
  });
});
