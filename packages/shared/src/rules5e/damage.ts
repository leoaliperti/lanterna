/**
 * Tipi di danno (D&D 5e 2024) e risposta del bersaglio: resistenza, immunita, vulnerabilita.
 * Funzioni pure, usate sia dalla scheda (danno del GM sul personaggio) sia dal server (danno a un token collegato).
 * Nessun testo di manuale: solo i nomi dei tipi e la regola di calcolo.
 */
import { z } from "zod";

export const DAMAGE_TYPES = [
  "acid",
  "bludgeoning",
  "cold",
  "fire",
  "force",
  "lightning",
  "necrotic",
  "piercing",
  "poison",
  "psychic",
  "radiant",
  "slashing",
  "thunder",
] as const;
export type DamageType = (typeof DAMAGE_TYPES)[number];
export const DamageTypeSchema = z.enum(DAMAGE_TYPES);

/** Tipi fisici: solo questi distinguono il danno magico da quello non magico. */
export const PHYSICAL_DAMAGE_TYPES = ["bludgeoning", "piercing", "slashing"] as const;
export type PhysicalDamageType = (typeof PHYSICAL_DAMAGE_TYPES)[number];

export function isPhysicalDamage(type: DamageType): type is PhysicalDamageType {
  return (PHYSICAL_DAMAGE_TYPES as readonly string[]).includes(type);
}

/** Un danno da applicare: tipo e, per i tipi fisici, se viene da un attacco magico. */
export interface DamageInput {
  type: DamageType;
  magical?: boolean;
}

export function isDamageType(value: string): value is DamageType {
  return (DAMAGE_TYPES as readonly string[]).includes(value);
}

export const DAMAGE_LIMITS = { maxEntries: 30 } as const;

/**
 * Voce di resistenza, immunita o vulnerabilita. `nonmagical` vale solo per i tipi fisici: la voce copre
 * solo il danno non magico di quel tipo (es. "contundente non magico").
 */
export const DamageEntrySchema = z
  .strictObject({
    type: DamageTypeSchema,
    nonmagical: z.boolean().default(false),
  })
  .refine((e) => !e.nonmagical || isPhysicalDamage(e.type), {
    message: "solo i danni fisici (contundente, perforante, tagliente) possono essere non magici",
    path: ["nonmagical"],
  });
export type DamageEntry = z.infer<typeof DamageEntrySchema>;

export const DamageResponseSchema = z.strictObject({
  resistances: z.array(DamageEntrySchema).max(DAMAGE_LIMITS.maxEntries).default([]),
  immunities: z.array(DamageEntrySchema).max(DAMAGE_LIMITS.maxEntries).default([]),
  vulnerabilities: z.array(DamageEntrySchema).max(DAMAGE_LIMITS.maxEntries).default([]),
});
export type DamageResponse = z.infer<typeof DamageResponseSchema>;

export const EMPTY_DAMAGE_RESPONSE: DamageResponse = { resistances: [], immunities: [], vulnerabilities: [] };

/** La voce copre il danno? Stesso tipo, e per le voci non magiche solo se il danno non e magico. */
export function entryCovers(entry: DamageEntry, damage: DamageInput): boolean {
  if (entry.type !== damage.type) return false;
  return !entry.nonmagical || !damage.magical;
}

export type DamageModifier = "normal" | "immune" | "resistant" | "vulnerable";

export interface AdjustedDamage {
  amount: number;
  modifier: DamageModifier;
}

/**
 * Danno dopo resistenze, immunita e vulnerabilita (regole 5e 2024):
 * - immunita: danno zero;
 * - resistenza: meta, per difetto;
 * - vulnerabilita: doppio;
 * - resistenza e vulnerabilita allo stesso danno: si annullano, il danno e normale.
 * Piu voci dello stesso tipo contano come una sola.
 */
export function adjustDamage(
  amount: number,
  damage: DamageInput | undefined,
  response: Partial<DamageResponse> | undefined,
): AdjustedDamage {
  const dmg = Math.max(0, Math.trunc(amount));
  if (!damage || !response || dmg === 0) return { amount: dmg, modifier: "normal" };
  const covers = (list: readonly DamageEntry[] | undefined) => (list ?? []).some((e) => entryCovers(e, damage));
  if (covers(response.immunities)) return { amount: 0, modifier: "immune" };
  const resistant = covers(response.resistances);
  const vulnerable = covers(response.vulnerabilities);
  if (resistant && vulnerable) return { amount: dmg, modifier: "normal" };
  if (resistant) return { amount: Math.floor(dmg / 2), modifier: "resistant" };
  if (vulnerable) return { amount: dmg * 2, modifier: "vulnerable" };
  return { amount: dmg, modifier: "normal" };
}
