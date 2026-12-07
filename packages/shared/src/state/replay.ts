/**
 * Contesto di "replay" interno: mentre il server riapplica gli inversi di un annulla, i controlli sul movimento
 * in combattimento e sul ripristino non si rifanno (il movimento è già stato validato quando è avvenuto).
 * Non è un parametro dei comandi: il client non può attivarlo. Restano i controlli di proprietà.
 */
let depth = 0;

export function replaying(): boolean {
  return depth > 0;
}

export function asReplay<T>(fn: () => T): T {
  depth++;
  try {
    return fn();
  } finally {
    depth--;
  }
}
