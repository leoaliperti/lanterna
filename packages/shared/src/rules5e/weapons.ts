/**
 * Armi: proprieta e definizione dell'arma nell'inventario. I nomi delle proprieta sono quelli inglesi
 * delle regole 5e 2024 (la sigla in interfaccia e tradotta nel client). Nessun testo di manuale.
 */
import { z } from "zod";
import { ABILITIES } from "./abilities.js";
import { DamageTypeSchema } from "./damage.js";

export const WEAPON_PROPERTIES = [
  "Ammunition",
  "Finesse",
  "Heavy",
  "Light",
  "Loading",
  "Mastery",
  "Range",
  "Reach",
  "Thrown",
  "Two-Handed",
  "Versatile",
] as const;
export type WeaponProperty = (typeof WEAPON_PROPERTIES)[number];
export const WeaponPropertySchema = z.enum(WEAPON_PROPERTIES);

export const WEAPON_CATEGORIES = ["simple", "martial"] as const;
export const WEAPON_KINDS = ["melee", "ranged"] as const;

/**
 * Arma nell'inventario. La statistica associata (`ability`) e la competenza sono quelle che il GM sceglie:
 * le regole non le ricavano dal nome. `damage` e la formula (es. `1d8`), tirata dal server come ogni formula.
 */
export const weaponDefSchema = z.strictObject({
  category: z.enum(WEAPON_CATEGORIES),
  kind: z.enum(WEAPON_KINDS),
  ability: z.enum(ABILITIES),
  proficient: z.boolean().default(true),
  /** Bonus magico o di altro tipo al tiro per colpire (e non al danno: quello sta nella formula). */
  attackBonus: z.number().int().min(-20).max(20).default(0),
  damage: z.string().trim().max(100).default(""),
  damageType: DamageTypeSchema,
  magical: z.boolean().default(false),
  properties: z.array(WeaponPropertySchema).max(WEAPON_PROPERTIES.length).default([]),
  /** Formula del danno a due mani, se l'arma ha la proprieta Versatile. */
  versatileDamage: z.string().trim().max(100).default(""),
});
export type WeaponDef = z.infer<typeof weaponDefSchema>;

export function hasWeaponProperty(weapon: Pick<WeaponDef, "properties">, property: WeaponProperty): boolean {
  return weapon.properties.includes(property);
}
