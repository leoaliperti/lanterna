import { z } from "zod";

/**
 * Tempo di gioco (M10 C): stesso formato di `Clock` (giorno dalla 1, minuto dalla mezzanotte).
 * Un effetto fuori dal combattimento scade quando l'orologio della campagna raggiunge `until`.
 */
export const GameTimeSchema = z.strictObject({
  day: z.number().int().min(1),
  minute: z.number().int().min(0).max(1439),
});
export type GameTime = z.infer<typeof GameTimeSchema>;

const MINUTES_PER_DAY = 1440;

/** Minuti trascorsi dal giorno 1 alle 0:00. */
export const minutesOf = (t: GameTime): number => (t.day - 1) * MINUTES_PER_DAY + t.minute;

/** L'istante `t` piu' `minutes` minuti di gioco (passa di giorno da solo). */
export function addMinutes(t: GameTime, minutes: number): GameTime {
  const total = minutesOf(t) + minutes;
  return { day: Math.floor(total / MINUTES_PER_DAY) + 1, minute: total % MINUTES_PER_DAY };
}

/** Un effetto con scadenza `until` è finito quando l'orologio `now` ha raggiunto (o superato) quell'istante. */
export const hasEnded = (until: GameTime, now: GameTime): boolean => minutesOf(now) >= minutesOf(until);
