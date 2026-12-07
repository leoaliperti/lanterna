import { WEAPON_PROPERTIES, DamageTypeSchema, type DamageType, type WeaponDef, type WeaponProperty } from "@lanterna/shared";
import { Picker, TextField, Toggle } from "../ui";
import { NumInput } from "./fields";
import { ABILITY_LABEL, DAMAGE_OPTIONS, WEAPON_CATEGORY_LABEL, WEAPON_KIND_LABEL } from "./sheetLogic";

/** Campi di un'arma nell'inventario (categoria, statistica, competenza, danno, proprieta). Controllato: `value` e `onChange`. */
export function WeaponFields({ value, onChange }: { value: WeaponDef; onChange: (next: WeaponDef) => void }) {
  const set = <K extends keyof WeaponDef>(key: K, v: WeaponDef[K]) => onChange({ ...value, [key]: v });
  const toggleProperty = (p: WeaponProperty, on: boolean) =>
    set("properties", on ? [...value.properties.filter((x) => x !== p), p] : value.properties.filter((x) => x !== p));
  const hasVersatile = value.properties.includes("Versatile");
  return (
    <fieldset className="s-form s-fieldset">
      <legend className="t-subhead">Arma</legend>
      <Picker
        showLabel
        label="Categoria"
        value={value.category}
        onValueChange={(v) => set("category", v as WeaponDef["category"])}
        options={Object.entries(WEAPON_CATEGORY_LABEL).map(([k, l]) => ({ value: k, label: l }))}
      />
      <Picker
        showLabel
        label="Tipo"
        value={value.kind}
        onValueChange={(v) => set("kind", v as WeaponDef["kind"])}
        options={Object.entries(WEAPON_KIND_LABEL).map(([k, l]) => ({ value: k, label: l }))}
      />
      <Picker
        showLabel
        label="Statistica associata"
        value={value.ability}
        onValueChange={(v) => set("ability", v as WeaponDef["ability"])}
        options={(["str", "dex", "con", "int", "wis", "cha"] as const).map((a) => ({ value: a, label: ABILITY_LABEL[a] }))}
      />
      <Toggle label="Competente con quest'arma" checked={value.proficient} onCheckedChange={(on) => set("proficient", on)} />
      <NumInput label="Bonus al tiro per colpire" value={value.attackBonus} min={-20} max={20} onValueChange={(n) => set("attackBonus", n)} />
      <TextField label="Danno (es. 1d8)" value={value.damage} maxLength={100} onChange={(e) => set("damage", e.target.value)} />
      <Picker
        showLabel
        label="Tipo di danno"
        value={value.damageType}
        onValueChange={(v) => set("damageType", DamageTypeSchema.parse(v) as DamageType)}
        options={DAMAGE_OPTIONS.map((o) => ({ value: o.value as string, label: o.label }))}
      />
      <Toggle label="Arma magica" checked={value.magical} onCheckedChange={(on) => set("magical", on)} />
      <p className="t-caption1 a-muted">Proprietà</p>
      <div className="s-grid2">
        {WEAPON_PROPERTIES.map((p) => (
          <Toggle key={p} label={p} checked={value.properties.includes(p)} onCheckedChange={(on) => toggleProperty(p, on)} />
        ))}
      </div>
      {hasVersatile ? (
        <TextField label="Danno a due mani (es. 1d10)" value={value.versatileDamage} maxLength={100} onChange={(e) => set("versatileDamage", e.target.value)} />
      ) : null}
    </fieldset>
  );
}
