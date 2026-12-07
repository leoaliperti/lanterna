import {
  CONDITIONS,
  DAMAGE_TYPES,
  EMPTY_DAMAGE_RESPONSE,
  LIMITS,
  SPELL_SCHOOLS,
  engineSheet,
  rollFor,
  type DamageResponse,
  type DamageType,
  type Ability,
  type CharacterSheet,
  type Proficiency,
  type RollEntry,
  type RollSpec,
  type RollTarget,
  type SheetAttack,
  type RulesContent,
  type SheetDoc,
  type SheetSummary,
  type Skill,
  type TokenVision,
  type TokenView
} from "@lanterna/shared";
import { CONDITION_LABELS } from "../table/conditions";

/** Logica pura della scheda nel client: etichette, ricerca, tiri, operazioni sul documento e sincronizzazione con il token. */

export const ABILITY_LABEL: Record<Ability, string> = {
  str: "Forza",
  dex: "Destrezza",
  con: "Costituzione",
  int: "Intelligenza",
  wis: "Saggezza",
  cha: "Carisma"
};

export const ABILITY_SHORT: Record<Ability, string> = { str: "FOR", dex: "DES", con: "COS", int: "INT", wis: "SAG", cha: "CAR" };

export const SKILL_LABEL: Record<Skill, string> = {
  acrobatics: "Acrobazia",
  animalHandling: "Addestrare animali",
  arcana: "Arcano",
  athletics: "Atletica",
  deception: "Inganno",
  history: "Storia",
  insight: "Intuizione",
  intimidation: "Intimidire",
  investigation: "Indagare",
  medicine: "Medicina",
  nature: "Natura",
  perception: "Percezione",
  performance: "Intrattenere",
  persuasion: "Persuasione",
  religion: "Religione",
  sleightOfHand: "Rapidità di mano",
  stealth: "Furtività",
  survival: "Sopravvivenza"
};

export const PROFICIENCY_LABEL: Record<Proficiency, string> = {
  none: "Nessuna",
  half: "Competenza",
  proficient: "Competenza",
  expertise: "Esperto"
};

/** Tipi di danno (regole 5e 2024), in italiano. */
export const DAMAGE_LABEL: Record<DamageType, string> = {
  acid: "Acido",
  bludgeoning: "Contundente",
  cold: "Freddo",
  fire: "Fuoco",
  force: "Forza",
  lightning: "Fulmine",
  necrotic: "Necrotico",
  piercing: "Perforante",
  poison: "Veleno",
  psychic: "Psichico",
  radiant: "Radiante",
  slashing: "Tagliente",
  thunder: "Tuonante"
};

export const DAMAGE_OPTIONS: ReadonlyArray<{ value: DamageType; label: string }> = DAMAGE_TYPES.map((t) => ({ value: t, label: DAMAGE_LABEL[t] }));

/** Testo del danno di un attacco o di un colpo: "Fuoco", "Contundente magico"... */
export function damageLabelOf(type: DamageType | "", magical: boolean): string {
  if (!type) return "";
  const physical = type === "bludgeoning" || type === "piercing" || type === "slashing";
  return physical ? `${DAMAGE_LABEL[type]} ${magical ? "magico" : "non magico"}` : DAMAGE_LABEL[type];
}

export const SCHOOL_LABEL: Record<(typeof SPELL_SCHOOLS)[number], string> = {
  abjuration: "Abiurazione",
  conjuration: "Evocazione",
  divination: "Divinazione",
  enchantment: "Ammaliamento",
  evocation: "Invocazione",
  illusion: "Illusione",
  necromancy: "Necromanzia",
  transmutation: "Trasmutazione"
};

export const AREA_LABEL = {
  none: "Nessuna",
  cone: "Cono",
  cube: "Cubo",
  cylinder: "Cilindro",
  emanation: "Emanazione",
  line: "Linea",
  sphere: "Sfera",
  wall: "Muro"
} as const;

export const RESOLUTION_LABEL = { none: "Nessuna", attack: "Tiro per colpire", save: "Tiro salvezza" } as const;
export const WEAPON_CATEGORY_LABEL = { simple: "Semplice", martial: "Marziale" } as const;
export const WEAPON_KIND_LABEL = { melee: "Da mischia", ranged: "A distanza" } as const;

export const SIZE_LABEL = {
  tiny: "Minuscola",
  small: "Piccola",
  medium: "Media",
  large: "Grande",
  huge: "Enorme",
  gargantuan: "Mastodontica"
} as const;

export const CASTER_LABEL = { full: "Pieno", half: "Mezzo", third: "Un terzo", pact: "Patto" } as const;

export function signed(n: number): string {
  return n >= 0 ? `+${n}` : `−${Math.abs(n)}`;
}

/** Testo senza maiuscole né accenti, per cercare in modo tollerante. */
export function normalize(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLocaleLowerCase("it").replace(/[']/g, "");
}

/** Vero se ogni parola della ricerca compare in almeno uno dei testi. */
export function matchesQuery(query: string, ...texts: Array<string | undefined>): boolean {
  const words = normalize(query).split(/\s+/).filter(Boolean);
  if (words.length === 0) return true;
  const hay = normalize(texts.filter(Boolean).join(" "));
  return words.every((w) => hay.includes(w));
}

/** Formula da inviare al server: `1d20+5`, con ` adv`/` dis` dalle condizioni. `null` = fallimento automatico (nessun tiro). */
export function formulaOf(spec: RollSpec): string | null {
  if (spec.autoFail) return null;
  return spec.formula + (spec.advantage ? " adv" : spec.disadvantage ? " dis" : "");
}

export function rollTargetFor(doc: SheetDoc, target: RollTarget): RollSpec {
  const { sheet, content } = engineSheet(doc);
  return rollFor(sheet, content, target);
}

/**
 * Scheda da usare per i tiri di un token. GM: la scheda collegata al token. Giocatore: il server non gli dà mai il
 * legame col token, quindi vale solo per un token SUO e per le SUE schede (pc): quella con lo stesso nome del token,
 * oppure l'unica che ha. Nessuna corrispondenza sicura = null (niente tiri, mai quelli di una scheda altrui).
 */
export function sheetForToken(
  token: Pick<TokenView, "id" | "name" | "ownerUserId">,
  sheets: readonly SheetSummary[],
  viewer: { userId: string; isGm: boolean }
): SheetSummary | null {
  if (viewer.isGm) return sheets.find((s) => s.tokenId === token.id) ?? null;
  if (token.ownerUserId === null || token.ownerUserId !== viewer.userId) return null;
  const mine = sheets.filter((s) => s.kind === "pc" && s.ownerUserId === viewer.userId);
  const byName = mine.filter((s) => normalize(s.name) === normalize(token.name));
  if (byName.length === 1) return byName[0]!;
  return mine.length === 1 ? mine[0]! : null;
}

/** Bersaglio del tiro di attacco di un'arma (formula d20 + bonus, vantaggio dalle condizioni). */
export function attackTargetOf(a: Pick<SheetAttack, "ability" | "proficient" | "bonus">): RollTarget {
  return { kind: "attack", ability: a.ability, proficient: a.proficient, bonus: a.bonus };
}

/** Formula d'attacco (`1d20+5`, con adv/dis) o null se fallimento automatico. */
export function attackFormulaOf(doc: SheetDoc, a: Pick<SheetAttack, "ability" | "proficient" | "bonus">): string | null {
  return formulaOf(rollTargetFor(doc, attackTargetOf(a)));
}

/** Formula di danno pulita, o null se l'arma non ne ha. L'esito è tirato dal server. */
export function damageFormulaOf(a: Pick<SheetAttack, "damage">): string | null {
  const f = a.damage.trim();
  return f === "" ? null : f;
}

/** Descrizione breve del vantaggio/svantaggio per chi legge (e per gli screen reader). */
export function modeNote(spec: RollSpec): string | null {
  if (spec.autoFail) return "fallimento automatico";
  if (spec.advantage) return "vantaggio";
  if (spec.disadvantage) return "svantaggio";
  return null;
}

/** Valore naturale del d20 tenuto in un tiro (per i tiri contro la morte). */
export function naturalD20(entry: RollEntry): number | null {
  for (const t of entry.terms) {
    if (t.kind !== "dice" || t.sides !== 20) continue;
    const kept = t.dice.find((d) => d.kept) ?? t.dice[0];
    if (kept) return kept.value;
  }
  return null;
}

/** Valore naturale del primo dado di un tiro (dadi vita). */
export function firstDie(entry: RollEntry): number | null {
  for (const t of entry.terms) {
    if (t.kind === "dice" && t.dice[0]) return (t.dice.find((d) => d.kept) ?? t.dice[0]).value;
  }
  return null;
}

type SheetOp = (sheet: CharacterSheet, content: RulesContent) => CharacterSheet;

/**
 * Applica un'operazione del motore (danno, cura, riposo, slot...) al documento. L'operazione lavora sulla
 * scheda "per il motore" (peso e armatura risolti); si copiano indietro solo i campi che le operazioni modificano.
 */
export function applySheetOp(doc: SheetDoc, op: SheetOp): SheetDoc {
  const { sheet, content } = engineSheet(doc);
  const r = op(sheet, content);
  return {
    ...doc,
    sheet: {
      ...doc.sheet,
      hp: r.hp,
      classes: r.classes,
      slotsSpent: r.slotsSpent,
      pactSlotsSpent: r.pactSlotsSpent,
      conditions: r.conditions,
      exhaustion: r.exhaustion,
      heroicInspiration: r.heroicInspiration
    }
  };
}

/** Aggiorna un campo della scheda di regole. */
export function patchSheet(doc: SheetDoc, patch: Partial<CharacterSheet>): SheetDoc {
  return { ...doc, sheet: { ...doc.sheet, ...patch } };
}

export function newId(): string {
  return globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

/* ---------------- Sincronizzazione scheda -> token (solo GM) ---------------- */

export interface TokenSyncUpdate {
  tokenId: string;
  patch: {
    health: { current: number; max: number; temp: number };
    conditions: Array<{ id: string; name: string }>;
    /** Velocità in piedi, dalla scheda: il limite di movimento in combattimento. */
    speed: number;
    /** Resistenze, immunità e vulnerabilità: il server le usa quando il GM applica danno al token. */
    damageResponse?: DamageResponse;
    /** Scurovisione della scheda sulla vista del token (il resto della vista resta com'è). */
    vision?: TokenVision;
  };
}

const ENGINE_CONDITIONS = new Set<string>(CONDITIONS);

/**
 * Regola: la scheda è la fonte di verità per PF e condizioni. La barra e le condizioni del token collegato si
 * riallineano alla scheda (il GM copia i valori dal client). Le condizioni del token che non sono del motore 5e restano.
 */
/**
 * Barra e condizioni dei token collegati a una scheda: la scheda è la fonte, quindi la vita del token si
 * riallinea sempre alla scheda (anche se il GM l'ha cambiata a mano sul token). Scrive solo ciò che è diverso.
 */
/**
 * Vista del token con la scurovisione della scheda: cambia solo `darkvision` (raggio, luci e illimitatezza restano).
 * Senza vista sul token si crea una vista (a vista illimitata, senza luce) solo se la scheda ha scurovisione.
 * `null` = nulla da scrivere.
 */
export function visionFromSheet(vision: TokenVision | null | undefined, darkvision: number): TokenVision | null {
  if (!vision) return darkvision > 0 ? { range: null, darkvision, bright: 0, dim: 0 } : null;
  return vision.darkvision === darkvision ? vision : { ...vision, darkvision };
}

export function planTokenSync(sheets: readonly SheetSummary[], tokens: readonly TokenView[]): TokenSyncUpdate[] {
  const updates: TokenSyncUpdate[] = [];
  for (const s of sheets) {
    if (!s.tokenId) continue;
    const token = tokens.find((t) => t.id === s.tokenId);
    if (!token) continue;
    const cap = LIMITS.hpMax;
    const max = Math.min(cap, s.hp.max);
    const health = { current: Math.min(max, s.hp.current), max, temp: Math.min(cap, s.hp.temp) };
    const keep = token.conditions.filter((c) => !ENGINE_CONDITIONS.has(c.id));
    const fromSheet = s.conditions.map((id) => ({ id, name: CONDITION_LABELS[id as keyof typeof CONDITION_LABELS] ?? id }));
    // Tre fallimenti ai tiri contro la morte: il personaggio è morto, anche sul token.
    const dead = s.dead ? [{ id: "dead", name: "Morto" }] : [];
    const conditions = [...keep, ...fromSheet, ...dead.filter((d) => !fromSheet.some((f) => f.id === d.id))].slice(0, LIMITS.maxConditions);
    const sameHealth =
      token.health !== null && token.health.current === health.current && token.health.max === health.max && token.health.temp === health.temp;
    const speed = s.speed;
    const sameSpeed = token.speed === speed;
    const sameConditions = token.conditions.length === conditions.length && token.conditions.every((c, i) => c.id === conditions[i]?.id && c.name === conditions[i]?.name);
    const sameDamage = JSON.stringify(token.damageResponse ?? EMPTY_DAMAGE_RESPONSE) === JSON.stringify(s.damageResponse);
    const vision = visionFromSheet(token.vision, s.darkvision);
    const sameVision = vision === null || vision === token.vision;
    if (sameHealth && sameConditions && sameSpeed && sameDamage && sameVision) continue;
    updates.push({
      tokenId: token.id,
      patch: {
        health,
        conditions,
        speed,
        ...(sameDamage ? {} : { damageResponse: s.damageResponse }),
        ...(sameVision || !vision ? {} : { vision }),
      },
    });
  }
  return updates;
}
