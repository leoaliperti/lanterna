import { describe, expect, it } from "vitest";
import { planSpellArea, saveOutcome, type SpellAreaForm } from "./areaLogic";

const valid: SpellAreaForm = { spell: "Palla di fuoco", kind: "circle", size: "20 ft", ability: "dex", dc: "15" };

describe("modulo dell'area d'incantesimo", () => {
  it("un modulo valido diventa un piano con dimensione in unità e CD numerica", () => {
    const r = planSpellArea(valid);
    expect(r).toEqual({
      ok: true,
      plan: { spell: "Palla di fuoco", ability: "dex", dc: 15, placement: { kind: "circle", units: 20 } },
    });
  });

  it("nome, dimensione e CD si controllano uno per uno", () => {
    const r = planSpellArea({ ...valid, spell: "  ", size: "grande", dc: "quindici" });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(Object.keys(r.errors).sort()).toEqual(["dc", "size", "spell"]);
  });

  it("rifiuta un nome con markup e una CD fuori dai limiti", () => {
    expect(planSpellArea({ ...valid, spell: "<i>x</i>" }).ok).toBe(false);
    expect(planSpellArea({ ...valid, dc: "0" }).ok).toBe(false);
    expect(planSpellArea({ ...valid, dc: "41" }).ok).toBe(false);
    expect(planSpellArea({ ...valid, dc: "14.5" }).ok).toBe(false);
  });

  it("accetta cono e linea con la stessa dimensione", () => {
    const cone = planSpellArea({ ...valid, kind: "cone", size: "15 ft" });
    expect(cone.ok && cone.plan.placement).toEqual({ kind: "cone", units: 15 });
    const line = planSpellArea({ ...valid, kind: "line", size: "60 ft" });
    expect(line.ok && line.plan.placement).toEqual({ kind: "line", units: 60 });
  });
});

describe("esito del tiro salvezza", () => {
  it("superato se il totale raggiunge la CD, fallito sotto", () => {
    expect(saveOutcome(15, 15)).toEqual({ success: true, text: "Totale 15 contro CD 15: superato." });
    expect(saveOutcome(14, 15).success).toBe(false);
  });
});
