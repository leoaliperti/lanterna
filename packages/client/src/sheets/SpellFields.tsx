import { useState } from "react";
import { SPELL_SCHOOLS, type SpellStats } from "@lanterna/shared";
import { Picker, TextArea, TextField, Toggle } from "../ui";
import { ABILITY_LABEL, AREA_LABEL, DAMAGE_OPTIONS, RESOLUTION_LABEL, SCHOOL_LABEL } from "./sheetLogic";

/** Dati di un incantesimo nel modulo: nome, livello, testo e categorie (statistiche). Controllato. */
export interface SpellFormValue extends SpellStats {
  name: string;
  level: number;
  /** Descrizione (testo dell'incantesimo). */
  notes: string;
}

const NO_SCHOOL = "__none__";

/**
 * Modulo di un incantesimo: tutte le categorie di una scheda (livello, scuola, tempo di lancio, gittata,
 * componenti V/S/M, durata, concentrazione, rituale, tiro, danno, classi, area, testo, a livello superiore).
 * Le statistiche le inserisce il GM: il programma non le ricava dal nome.
 */
export function SpellFields({ value, onChange }: { value: SpellFormValue; onChange: (next: SpellFormValue) => void }) {
  const set = <K extends keyof SpellFormValue>(key: K, v: SpellFormValue[K]) => onChange({ ...value, [key]: v });
  const setComponents = (patch: Partial<SpellFormValue["components"]>) => set("components", { ...value.components, ...patch });
  const setArea = (patch: Partial<SpellFormValue["area"]>) => set("area", { ...value.area, ...patch });
  const [classesText, setClassesText] = useState(value.classes.join(", "));
  return (
    <fieldset className="s-form s-fieldset">
      <legend className="t-subhead">Incantesimo</legend>
      <TextField label="Nome dell'incantesimo" value={value.name} maxLength={200} required onChange={(e) => set("name", e.target.value)} />
      <Picker
        showLabel
        label="Livello"
        value={String(value.level)}
        onValueChange={(v) => set("level", Number(v))}
        options={Array.from({ length: 10 }, (_, i) => ({ value: String(i), label: i === 0 ? "Trucchetto" : `Livello ${i}` }))}
      />
      <Picker
        showLabel
        label="Scuola"
        value={value.school ?? NO_SCHOOL}
        onValueChange={(v) => set("school", v === NO_SCHOOL ? undefined : (v as SpellFormValue["school"]))}
        options={[{ value: NO_SCHOOL, label: "Non indicata" }, ...SPELL_SCHOOLS.map((s) => ({ value: s, label: SCHOOL_LABEL[s] }))]}
      />
      <TextField label="Tempo di lancio (es. 1 azione)" value={value.castingTime} maxLength={100} onChange={(e) => set("castingTime", e.target.value)} />
      <TextField label="Gittata (es. 30 piedi)" value={value.range} maxLength={100} onChange={(e) => set("range", e.target.value)} />
      <p className="t-caption1 a-muted">Componenti</p>
      <div className="s-grid2">
        <Toggle label="Verbale (V)" checked={value.components.verbal} onCheckedChange={(on) => setComponents({ verbal: on })} />
        <Toggle label="Somatica (S)" checked={value.components.somatic} onCheckedChange={(on) => setComponents({ somatic: on })} />
        <Toggle label="Materiale (M)" checked={value.components.material} onCheckedChange={(on) => setComponents({ material: on })} />
      </div>
      {value.components.material ? (
        <TextField label="Componenti materiali" value={value.components.materialText} maxLength={300} onChange={(e) => setComponents({ materialText: e.target.value })} />
      ) : null}
      <TextField label="Durata (es. 1 minuto)" value={value.duration} maxLength={100} onChange={(e) => set("duration", e.target.value)} />
      <div className="s-grid2">
        <Toggle label="Concentrazione" checked={value.concentration} onCheckedChange={(on) => set("concentration", on)} />
        <Toggle label="Rituale" checked={value.ritual} onCheckedChange={(on) => set("ritual", on)} />
      </div>
      <Picker
        showLabel
        label="Effetto"
        value={value.resolution}
        onValueChange={(v) => set("resolution", v as SpellFormValue["resolution"])}
        options={Object.entries(RESOLUTION_LABEL).map(([k, l]) => ({ value: k, label: l }))}
      />
      {value.resolution === "save" ? (
        <Picker
          showLabel
          label="Caratteristica del tiro salvezza"
          value={value.saveAbility ?? "wis"}
          onValueChange={(v) => set("saveAbility", v as SpellFormValue["saveAbility"])}
          options={(["str", "dex", "con", "int", "wis", "cha"] as const).map((a) => ({ value: a, label: ABILITY_LABEL[a] }))}
        />
      ) : null}
      <TextField label="Danno (es. 3d6)" value={value.damage} maxLength={100} onChange={(e) => set("damage", e.target.value)} />
      <Picker
        showLabel
        label="Tipo di danno"
        value={value.damageType || "__none__"}
        onValueChange={(v) => set("damageType", v === "__none__" ? "" : (v as SpellFormValue["damageType"]))}
        options={[{ value: "__none__", label: "Nessuno" }, ...DAMAGE_OPTIONS.map((o) => ({ value: o.value as string, label: o.label }))]}
      />
      <TextField
        label="Classi (separate da virgola)"
        value={classesText}
        maxLength={300}
        onChange={(e) => setClassesText(e.target.value)}
        onBlur={() => set("classes", parseClasses(classesText))}
      />
      <Picker
        showLabel
        label="Forma dell'area"
        value={value.area.shape}
        onValueChange={(v) => setArea({ shape: v as SpellFormValue["area"]["shape"] })}
        options={Object.entries(AREA_LABEL).map(([k, l]) => ({ value: k, label: l }))}
      />
      {value.area.shape !== "none" ? (
        <TextField label="Dimensione dell'area (es. 15 piedi)" value={value.area.size} maxLength={60} onChange={(e) => setArea({ size: e.target.value })} />
      ) : null}
      <TextArea label="Testo" value={value.notes} maxLength={2000} rows={5} onChange={(e) => set("notes", e.target.value)} />
      <TextArea label="A un livello superiore" value={value.higherLevels} maxLength={2000} rows={3} onChange={(e) => set("higherLevels", e.target.value)} />
    </fieldset>
  );
}

/** Testo delle classi -> elenco (una voce per classe, senza vuoti e senza duplicati). */
export function parseClasses(text: string): string[] {
  const names = text.split(",").map((s) => s.trim()).filter((s) => s.length > 0 && s.length <= 64);
  return [...new Set(names)].slice(0, 12);
}
