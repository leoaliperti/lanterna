import type { LightLevel } from "@lanterna/shared";

/**
 * Colori dei livelli di luce e del terreno difficile sulla mappa. Diversi fra loro e dalla nebbia (verde/rosso):
 * luce intensa giallo caldo, penombra azzurro-grigio, buio indaco profondo; terreno difficile marrone trasparente.
 */
export const LIGHT_COLORS: Record<LightLevel, number> = {
  bright: 0xffd166,
  dim: 0x7d8fd9,
  dark: 0x1d0f3d,
};

/** Alpha del riempimento di una zona di luce (penombra più leggera del buio). */
export const LIGHT_ALPHA: Record<LightLevel, number> = { bright: 0.2, dim: 0.3, dark: 0.55 };

/** Marrone trasparente del terreno difficile. */
export const TERRAIN_COLOR = 0x8b5a2b;
export const TERRAIN_ALPHA = 0.35;
