import { ABILITIES, SaveDcSchema, SpellNameSchema, parseAreaSize, type Ability, type CastAreaKind } from "@lanterna/shared";

/** Logica pura delle aree d'incantesimo sulla mappa: moduli del GM e tiro salvezza del giocatore. */

export const AREA_KIND_LABEL: Record<CastAreaKind, string> = {
  circle: "Sfera, emanazione o cilindro (cerchio)",
  cone: "Cono",
  line: "Linea",
};

export interface SpellAreaForm {
  spell: string;
  kind: CastAreaKind;
  /** Testo libero come sulla scheda: "15 ft", "raggio 20 ft". */
  size: string;
  ability: Ability;
  /** CD del tiro salvezza, come testo del campo. */
  dc: string;
}

export interface SpellAreaPlan {
  spell: string;
  ability: Ability;
  dc: number;
  placement: { kind: CastAreaKind; units: number };
}

export type SpellAreaErrors = Partial<Record<"spell" | "size" | "dc", string>>;

/** Controlla il modulo e, se è valido, ne ricava il piano da piazzare. */
export function planSpellArea(form: SpellAreaForm): { ok: true; plan: SpellAreaPlan } | { ok: false; errors: SpellAreaErrors } {
  const errors: SpellAreaErrors = {};
  const spell = SpellNameSchema.safeParse(form.spell);
  if (!spell.success) errors.spell = "Scrivi il nome dell'incantesimo (senza < o >).";
  const units = parseAreaSize(form.size);
  if (units === null) errors.size = "Indica la dimensione con un numero, per esempio 15 ft.";
  const dc = /^\d+$/.test(form.dc.trim()) ? SaveDcSchema.safeParse(Number(form.dc.trim())) : null;
  if (!dc?.success) errors.dc = "La CD è un numero intero da 1 a 40.";
  if (Object.keys(errors).length > 0 || !spell.success || units === null || !dc?.success) return { ok: false, errors };
  if (!(ABILITIES as readonly string[]).includes(form.ability)) return { ok: false, errors: { dc: "Caratteristica non valida." } };
  return {
    ok: true,
    plan: { spell: spell.data, ability: form.ability, dc: dc.data, placement: { kind: form.kind, units } },
  };
}

/** Esito di un tiro salvezza contro la CD: superato se il totale la raggiunge. */
export function saveOutcome(total: number, dc: number): { success: boolean; text: string } {
  const success = total >= dc;
  return { success, text: `Totale ${total} contro CD ${dc}: ${success ? "superato" : "fallito"}.` };
}
