import { z } from "zod";
import { ABILITIES } from "../rules5e/abilities.js";
import { ShapeSchema, type Shape } from "../state/shapes.js";
import { IdSchema } from "../state/limits.js";

/**
 * Area d'incantesimo lanciata dal GM (M11): il server trova i token dentro la forma e manda a CIASCUN
 * PROPRIETARIO di un token colpito un `save.prompt` (solo a lui): il tiro salvezza lo fa il giocatore.
 * Nessuno stato cambia: l'avviso è effimero, come le misure. La forma pubblica si mostra a parte con `ephemeral.show`.
 */

export type CastShape = Extract<Shape, { kind: "circle" | "cone" | "line" }>;

/** Vero per le forme che possono fare da area d'incantesimo (cerchio, cono, linea). */
export function isCastShape(shape: Shape): shape is CastShape {
  return shape.kind === "circle" || shape.kind === "cone" || shape.kind === "line";
}

const CastShapeSchema = ShapeSchema.refine(isCastShape, { message: "forma d'area non valida" });

export const SpellNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .refine((s) => ![...s].some((ch) => ch.charCodeAt(0) < 32 || ch === "<" || ch === ">"), "nome non valido");

export const SaveDcSchema = z.number().int().min(1).max(40);

export const AreaCastSchema = z.strictObject({
  type: z.literal("area.cast"),
  requestId: IdSchema,
  sceneId: IdSchema,
  shape: CastShapeSchema,
  spell: SpellNameSchema,
  ability: z.enum(ABILITIES),
  dc: SaveDcSchema,
});
export type AreaCast = z.infer<typeof AreaCastSchema>;

/** Avviso al proprietario di un token dentro l'area. `sheetId` è la sua scheda collegata (se c'è). */
export const SavePromptSchema = z.strictObject({
  type: z.literal("save.prompt"),
  id: IdSchema,
  sceneId: IdSchema,
  tokenId: IdSchema,
  sheetId: IdSchema.nullable(),
  spell: SpellNameSchema,
  ability: z.enum(ABILITIES),
  dc: SaveDcSchema,
});
export type SavePrompt = z.infer<typeof SavePromptSchema>;

