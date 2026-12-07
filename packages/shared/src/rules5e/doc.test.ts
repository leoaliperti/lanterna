import { describe, expect, it } from "vitest";
import {
  blankDoc,
  deriveDoc,
  engineSheet,
  inventoryWeight,
  isSaveLogAppend,
  MAX_SAVE_LOG,
  type SaveLogEntry,
  monsterDocFromContent,
  parseSheetDoc,
  sheetDocSchema,
  snapshotOf,
} from "./doc.js";

describe("documento della scheda", () => {
  it("il documento vuoto è valido e derivabile", () => {
    const doc = blankDoc("Prova");
    expect(deriveDoc(doc).level).toBe(1);
    expect(snapshotOf(doc).hp).toEqual({ current: 8, max: 8, temp: 0 });
  });

  it("rifiuta classi senza dado vita, campi sconosciuti e id oggetto duplicati", () => {
    const base = { sheet: { abilities: { str: 10, dex: 10, con: 10, int: 10, wis: 10, cha: 10 }, classes: [{ id: "x", level: 1 }] } };
    expect(sheetDocSchema.safeParse(base).success).toBe(false);
    expect(sheetDocSchema.safeParse({ ...blankDoc(), extra: 1 }).success).toBe(false);
    const dup = { ...blankDoc(), extras: { inventory: [{ id: "a", name: "A" }, { id: "a", name: "B" }] } };
    expect(sheetDocSchema.safeParse(dup).success).toBe(false);
  });

  it("l'armatura viene dall'inventario e un'armatura cancellata non fa lanciare derive", () => {
    const doc = parseSheetDoc({
      ...blankDoc("A"),
      sheet: { ...blankDoc("A").sheet, equipment: { armorId: "arm", shield: false } },
      extras: { inventory: [{ id: "arm", name: "Armatura di prova", armor: { category: "heavy", baseAc: 16 } }] },
    });
    expect(deriveDoc(doc).armorClass).toBe(16);
    const gone = { ...doc, extras: { ...doc.extras, inventory: [] } };
    expect(deriveDoc(gone).armorClass).toBe(10);
  });

  it("il peso arriva dall'inventario", () => {
    const doc = parseSheetDoc({
      ...blankDoc(),
      extras: { inventory: [{ id: "a", name: "A", quantity: 3, weight: 2.5 }] },
    });
    expect(inventoryWeight(doc.extras)).toBe(7.5);
    expect(engineSheet(doc).sheet.carriedWeight).toBe(7.5);
  });

  it("monsterDocFromContent riproduce PF e CA importati", () => {
    const doc = monsterDocFromContent("Gufo di prova", { hp: 37, ac: 14, speed: 40, str: 8, dex: 14, con: 12, text: "Testo inventato." });
    const d = deriveDoc(doc);
    expect(d.hpMax).toBe(37);
    expect(d.armorClass).toBe(14);
    expect(d.speed).toBe(40);
    expect(doc.extras.statblockText).toBe("Testo inventato.");
    const other = monsterDocFromContent("X", { abilities: { forza: 20, con: 6 }, hp: { average: 5 } });
    expect(deriveDoc(other).abilities.str.score).toBe(20);
    expect(deriveDoc(other).hpMax).toBe(5);
  });

  describe("registro delle salvezze da area", () => {
    const entry = (n: number, over: Partial<SaveLogEntry> = {}): SaveLogEntry => ({
      id: `p${n}`, at: "2026-01-01T10:00:00.000Z", spell: "Palla di prova", ability: "dex", dc: 14, total: 10 + n, success: false, ...over,
    });

    it("le schede vecchie (senza campo) hanno un registro vuoto", () => {
      const legacy = parseSheetDoc({ sheet: blankDoc("x").sheet, extras: {} });
      expect(legacy.extras.saveLog).toEqual([]);
      expect(blankDoc("y").extras.saveLog).toEqual([]);
    });

    it("accetta voci valide e rifiuta voci malformate o oltre il tetto", () => {
      const base = blankDoc("x");
      const ok = (saveLog: unknown) => sheetDocSchema.safeParse({ ...base, extras: { ...base.extras, saveLog } }).success;
      expect(ok([entry(1)])).toBe(true);
      expect(ok([{ ...entry(1), ability: "luck" }])).toBe(false);
      expect(ok([{ ...entry(1), extra: 1 }])).toBe(false);
      expect(ok([{ ...entry(1), spell: "" }])).toBe(false);
      expect(ok(Array.from({ length: MAX_SAVE_LOG }, (_, i) => entry(i)))).toBe(true);
      expect(ok(Array.from({ length: MAX_SAVE_LOG + 1 }, (_, i) => entry(i)))).toBe(false);
    });

    it("isSaveLogAppend: solo aggiunte in coda (con scarto dei più vecchi)", () => {
      const a = [entry(1), entry(2)];
      expect(isSaveLogAppend(a, a)).toBe(true);
      expect(isSaveLogAppend(a, [...a, entry(3)])).toBe(true);
      expect(isSaveLogAppend(a, [entry(2), entry(3)])).toBe(false);
      const full = Array.from({ length: MAX_SAVE_LOG }, (_, i) => entry(i));
      expect(isSaveLogAppend(full, [...full.slice(1), entry(99)])).toBe(true);
      expect(isSaveLogAppend(a, [])).toBe(false);
      expect(isSaveLogAppend(a, [entry(1, { success: true }), entry(2)])).toBe(false);
      expect(isSaveLogAppend(a, [entry(2), entry(1)])).toBe(false);
    });
  });
});
