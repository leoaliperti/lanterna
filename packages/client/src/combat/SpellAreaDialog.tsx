import { useState, type FormEvent } from "react";
import { ABILITIES, type Ability, type CastAreaKind } from "@lanterna/shared";
import { ABILITY_LABEL } from "../sheets/sheetLogic";
import { Button, Picker, Sheet, TextField } from "../ui";
import { AREA_KIND_LABEL, planSpellArea, type SpellAreaErrors, type SpellAreaForm, type SpellAreaPlan } from "./areaLogic";
import "./combat.css";

export interface SpellAreaDialogProps {
  open: boolean;
  onClose: () => void;
  /** Modulo valido: il padre attiva il piazzamento sulla mappa. */
  onStart: (plan: SpellAreaPlan) => void;
}

const EMPTY: SpellAreaForm = { spell: "", kind: "circle", size: "", ability: "dex", dc: "" };
const KIND_OPTIONS = (Object.keys(AREA_KIND_LABEL) as CastAreaKind[]).map((k) => ({ value: k as string, label: AREA_KIND_LABEL[k] }));
const ABILITY_OPTIONS = ABILITIES.map((a) => ({ value: a as string, label: ABILITY_LABEL[a] }));

/**
 * Il GM sceglie l'incantesimo, la forma, la dimensione e il tiro salvezza; poi piazza l'area sulla mappa.
 * Il server non sa nulla di questo modulo: manda solo la forma e il tiro ai proprietari dei token dentro.
 */
export function SpellAreaDialog({ open, onClose, onStart }: SpellAreaDialogProps) {
  const [form, setForm] = useState<SpellAreaForm>(EMPTY);
  const [errors, setErrors] = useState<SpellAreaErrors>({});
  const set = <K extends keyof SpellAreaForm>(key: K, value: SpellAreaForm[K]) => setForm((f) => ({ ...f, [key]: value }));

  function submit(e: FormEvent) {
    e.preventDefault();
    const r = planSpellArea(form);
    if (!r.ok) {
      setErrors(r.errors);
      return;
    }
    setErrors({});
    onStart(r.plan);
  }

  return (
    <Sheet open={open} onOpenChange={(o) => !o && onClose()} title="Area d'incantesimo">
      <form className="c-form" noValidate onSubmit={submit}>
        <TextField label="Incantesimo" value={form.spell} onChange={(e) => set("spell", e.target.value)} error={errors.spell} autoComplete="off" />
        <div className="a-field-group">
          <span className="t-footnote a-muted">Forma</span>
          <Picker label="Forma dell'area" options={KIND_OPTIONS} value={form.kind} onValueChange={(v) => set("kind", v as CastAreaKind)} />
        </div>
        <TextField
          label="Dimensione"
          value={form.size}
          onChange={(e) => set("size", e.target.value)}
          helper="Come sulla scheda: 15 ft, raggio 20 ft."
          error={errors.size}
          autoComplete="off"
        />
        <div className="a-field-group">
          <span className="t-footnote a-muted">Tiro salvezza di</span>
          <Picker label="Caratteristica del tiro salvezza" options={ABILITY_OPTIONS} value={form.ability} onValueChange={(v) => set("ability", v as Ability)} />
        </div>
        <TextField label="CD del tiro salvezza" inputMode="numeric" value={form.dc} onChange={(e) => set("dc", e.target.value)} error={errors.dc} autoComplete="off" />
        <div className="c-form__actions">
          <Button variant="gray" onClick={onClose}>
            Annulla
          </Button>
          <Button type="submit">Piazza l'area</Button>
        </div>
      </form>
    </Sheet>
  );
}
