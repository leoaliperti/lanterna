/**
 * Incantesimi: categorie della scheda (scuola, tempo di lancio, gittata, componenti, durata, area...).
 * Le statistiche le inserisce il GM a mano: qui ci sono solo i valori ammessi e lo schema.
 */
import { z } from "zod";
import { ABILITIES } from "./abilities.js";
import { DamageTypeSchema } from "./damage.js";

export const SPELL_SCHOOLS = [
  "abjuration",
  "conjuration",
  "divination",
  "enchantment",
  "evocation",
  "illusion",
  "necromancy",
  "transmutation",
] as const;
export const SpellSchoolSchema = z.enum(SPELL_SCHOOLS);

export const SPELL_AREA_SHAPES = ["none", "cone", "cube", "cylinder", "emanation", "line", "sphere", "wall"] as const;
export const SpellAreaShapeSchema = z.enum(SPELL_AREA_SHAPES);

/** Come agisce l'incantesimo: nessuno (tiro di attacco o salvezza assenti), tiro per colpire, tiro salvezza. */
export const SPELL_RESOLUTIONS = ["none", "attack", "save"] as const;
export const SpellResolutionSchema = z.enum(SPELL_RESOLUTIONS);

export const spellComponentsSchema = z.strictObject({
  verbal: z.boolean().default(false),
  somatic: z.boolean().default(false),
  material: z.boolean().default(false),
  /** Descrizione dei componenti materiali (solo se `material`). */
  materialText: z.string().trim().max(300).default(""),
});
export type SpellComponents = z.infer<typeof spellComponentsSchema>;

export const spellAreaSchema = z.strictObject({
  shape: SpellAreaShapeSchema.default("none"),
  /** Dimensione in testo libero (es. "15 ft" o "raggio 20 ft"): le unita le sceglie il GM. */
  size: z.string().trim().max(60).default(""),
});
export type SpellArea = z.infer<typeof spellAreaSchema>;

/** Campi statistici di un incantesimo, tutti facoltativi (vuoto = non compilato). */
export const spellStatsSchema = z.strictObject({
  school: SpellSchoolSchema.optional(),
  castingTime: z.string().trim().max(100).default(""),
  range: z.string().trim().max(100).default(""),
  components: spellComponentsSchema.prefault({}),
  duration: z.string().trim().max(100).default(""),
  concentration: z.boolean().default(false),
  ritual: z.boolean().default(false),
  resolution: SpellResolutionSchema.default("none"),
  /** Caratteristica del tiro salvezza (solo con `resolution: "save"`). */
  saveAbility: z.enum(ABILITIES).optional(),
  damage: z.string().trim().max(100).default(""),
  damageType: DamageTypeSchema.or(z.literal("")).default(""),
  /** Classi che possono sceglierlo (testo libero, una per voce). */
  classes: z.array(z.string().trim().min(1).max(64)).max(12).default([]),
  area: spellAreaSchema.prefault({}),
  /** Effetto a un livello superiore. */
  higherLevels: z.string().max(2000).default(""),
});
export type SpellStats = z.infer<typeof spellStatsSchema>;
