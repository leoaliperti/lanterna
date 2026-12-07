import type { FogMask, FogShape, LightLevel, Shape, ShownShape, WallPatch } from "@lanterna/shared";
import type { FogMode } from "../fog/fogLogic";

/** Tipi pubblici del canvas della mappa. Tutte le coordinate di mappa sono in pixel dell'immagine di sfondo. */

export interface Point {
  x: number;
  y: number;
}

export interface Size {
  width: number;
  height: number;
}

export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** Trasformazione mappa -> schermo: `schermo = mappa * scale + (x, y)`, in pixel CSS. */
export interface Viewport {
  x: number;
  y: number;
  scale: number;
}

export interface MapBackground {
  url: string;
  /** Dimensioni native dell'immagine in pixel. */
  width: number;
  height: number;
}

export interface GridConfig {
  /** Lato della cella in pixel di mappa. */
  cellSize: number;
  /** Colore CSS (`#rrggbb`). */
  color: string;
  /** 0..1 */
  opacity: number;
  offsetX: number;
  offsetY: number;
  /** Se attivo, i token si agganciano alla cella al rilascio. */
  snap: boolean;
  /** Se false la griglia non viene disegnata (lo snap resta quello di `snap`). Default true. */
  visible?: boolean;
}

export interface GameScale {
  unitsPerCell: number;
  /** Es. "piedi", "m". */
  unitLabel: string;
}

export type TokenKind = "character" | "npc" | "monster" | "object";
/** Forma del token: cerchio di default. */
export type TokenShape = "circle" | "square" | "diamond" | "hexagon" | "triangle";

export interface TokenCondition {
  id: string;
  /** Nome leggibile (accessibilita', tooltip). */
  label: string;
  /** Glifo breve disegnato nel badge (una o due lettere o un emoji). Default: iniziale dell'etichetta. */
  icon?: string;
  /** Colore del badge (`#rrggbb`). */
  color?: string;
}

export interface TokenHealth {
  current: number;
  max: number;
  temp?: number;
}

export interface MapToken {
  id: string;
  /** Centro del token, in pixel di mappa. */
  x: number;
  y: number;
  /** Lato in celle (0.5, 1, 2, 3...). */
  size: number;
  /** Gradi, senso orario. */
  rotation: number;
  imageUrl?: string;
  /** Colore di riempimento (`#rrggbb`) usato senza immagine. */
  color?: string;
  label?: string;
  kind: TokenKind;
  /** Forma (assente = cerchio). */
  shape?: TokenShape;
  /** Numero da mostrare sul token (assente o null = nessuno). */
  number?: number | null;
  hidden?: boolean;
  conditions?: readonly TokenCondition[];
  /** Mostrata solo se il padre la fornisce (il server la invia solo a GM e proprietario). */
  health?: TokenHealth;
  /** E' il turno di questo token (combattimento). */
  turn?: boolean;
  /** Numero di effetti temporanei attivi che l'utente puo' vedere. */
  effects?: number;
}

/** Forma effimera ricevuta (o creata qui) da mostrare finche' non scade: `expiresAt` in `Date.now()`. */
export interface MapEphemeral {
  key: string;
  shape: ShownShape;
  /** `#rrggbb`; default: il colore d'accento. */
  color?: string;
  expiresAt: number;
  ttlMs: number;
}

/** Richiamo visivo breve su un token (avvisi di turno e di effetti). `key` identifica l'evento: si anima una volta sola. */
export interface MapPulse {
  key: string;
  tokenId: string;
  kind: "turn" | "warn" | "expired";
}

export type MapRole = "gm" | "player";

/** Tessera della mappa servita dal server (solo giocatori, scene con nebbia). */
export interface MapTile {
  /** `col,row` */
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  /** Cambia quando cambia la copertura: la tessera si ricarica. */
  key: string;
  url: string;
}

/** Nebbia da disegnare. Il canvas non decide nulla: mostra la maschera che il padre gli passa. */
export interface MapFog {
  sceneId: string;
  /** Griglia della nebbia (indipendente da quella della scena). */
  geometry: { cellSize: number; offsetX: number; offsetY: number };
  /** Maschera da disegnare: quella del giocatore, oppure per il GM quella che sta controllando. `null` = nessun velo. */
  mask: FogMask | null;
  /** Giocatore: velo opaco. GM: velo in trasparenza. */
  opaque: boolean;
  /** Tessere da mostrare come sfondo (giocatore). Vuoto per il GM, che ha la mappa intera. */
  tiles: readonly MapTile[];
}

/** Muro o porta: il GM riceve un solo segmento, il giocatore i pezzi nelle celle rivelate. */
export interface MapWall {
  id: string;
  door: boolean;
  open: boolean;
  /** `x1, y1, x2, y2, ...` */
  segments: readonly number[];
}

/** Aiuto visivo: area vista da un token (non modifica la nebbia). */
export interface MapSight {
  tokenId: string;
  polygon: readonly number[];
  light: { bright: readonly number[]; dim: readonly number[] } | null;
}

export type RulerMode = "euclidean" | "grid";

/** Livello di un oggetto di scena: `background` sotto la griglia, `ground` sotto i token, `above` sopra i token. */
export type MapPropLayer = "background" | "ground" | "above";

/** Oggetto di scena (M10). */
export interface MapProp {
  id: string;
  url: string;
  /** Centro e dimensioni in pixel di mappa. */
  x: number;
  y: number;
  width: number;
  height: number;
  rotation: number;
  layer: MapPropLayer;
  opacity: number;
  /** Solo `above`: si schiarisce quando un token dell'osservatore e' sotto. */
  fade: boolean;
  /** Solo GM: nascosto ai giocatori (disegnato attenuato). */
  hidden?: boolean;
}

/** Modifica di un oggetto in corso o appena rilasciata (posizione, rotazione, dimensioni). */
export interface PropPatchDraft {
  x?: number;
  y?: number;
  rotation?: number;
  width?: number;
  height?: number;
}

/** Luce per area vista dal GM: penombra e buio come terne di celle nella griglia della luce. */
export interface MapLight {
  geometry: { cellSize: number; offsetX: number; offsetY: number };
  dim: readonly number[];
  dark: readonly number[];
}

/** Parte "dati" delle props: tutto cio' che descrive la scena. */
export interface MapScene {
  background: MapBackground;
  grid: GridConfig;
  scale: GameScale;
  tokens: readonly MapToken[];
  role: MapRole;
  /** Token che l'utente corrente puo' spostare (il server rifiuta comunque gli altri). */
  movableTokenIds: readonly string[];
  /** Nebbia di guerra (assente = scena senza nebbia). */
  fog?: MapFog | null;
  walls?: readonly MapWall[];
  /** Oggetti di scena su livelli (M10). */
  objects?: readonly MapProp[];
  /** Terreno difficile: celle della griglia (colonna, riga) come coppie piatte. */
  difficult?: readonly number[];
  /** Luce per area (M11): solo il GM la riceve. Assente = nessuna luce. */
  light?: MapLight | null;
  /** Solo GM con la scheda Oggetti aperta: gli oggetti si selezionano e si spostano col mouse. */
  propsEditable?: boolean;
  /** Mostra i muri (il GM puo' nasconderli). Default true. */
  wallsVisible?: boolean;
  /** Aiuto visivo della vista dei token. Assente = nascosto. */
  sight?: readonly MapSight[];
  /** Token sotto il puntatore: solo lì si vedono le condizioni (badge). */
  hoverTokenId?: string | null;
  /** Forme effimere (misure pubbliche, frecce, ping) con scadenza e dissolvenza. */
  ephemerals?: readonly MapEphemeral[];
  /** Richiami visivi sui token. */
  pulses?: readonly MapPulse[];
  /** Misura del righello: Euclidea (default) o a griglia (diagonali = cella, come in 5e). */
  rulerMode?: RulerMode;
}

/** `draft` mentre si trascina, `end` al rilascio. */
export type ShapePhase = "draft" | "end";

export interface MapHandlers {
  /** Solo GM, con la scheda Oggetti aperta: trascinamento, rotazione o ridimensionamento di un oggetto di scena. */
  onPropUpdate?: (propId: string, patch: PropPatchDraft) => void;
  /** Token sotto il puntatore (o `null`): il controller lo comunica alla vista per mostrare i badge. */
  onHoverToken?: (id: string | null) => void;
  /** Una forma di misura o segnalazione e' cambiata (trascinamento) o e' finita (rilascio). Il padre decide chi la vede. */
  onShape?: (shape: Shape, phase: ShapePhase) => void;
  /** Area d'incantesimo in piazzamento: la forma sotto il puntatore (`null` = nulla da mostrare). Solo anteprima. */
  onAreaPlace?: (shape: Shape | null) => void;
  /** Clic sinistro con un'area in piazzamento: la forma da lanciare. */
  onAreaConfirm?: (shape: Shape) => void;
  /** Piazzamento annullato (Esc o clic destro). */
  onAreaCancel?: () => void;
  /** La forma in costruzione e' stata annullata (Esc, cambio strumento). */
  onShapeCancel?: () => void;
  /** Tasto destro o pressione lunga: `x`, `y` in coordinate del canvas; `tokenId` se sopra un token. */
  onContextMenu?: (x: number, y: number, tokenId: string | null) => void;
  /** Tasto non gestito dalla mappa (scorciatoie delle azioni). Ritorna true se lo ha usato. */
  onKey?: (key: string, shift: boolean) => boolean;
  /** Al rilascio, con la posizione del centro gia' agganciata alla cella se `grid.snap`. */
  onMoveToken?: (id: string, x: number, y: number) => void;
  /** Un token comincia a essere trascinato (o spostato con la rotella): da dove parte, lato in celle. Lascia lo spettro. */
  onMoveStart?: (id: string, from: Point, size: number) => void;
  /** Il trascinamento è finito (il token è stato rilasciato): lo spettro del token sparisce. */
  onMoveEnd?: (id: string) => void;
  /** Un token si sposta da tastiera: lascia lo spettro nella posizione di partenza. */
  onNudge?: (id: string, from: Point, size: number) => void;
  /** Invio: chiude gli spettri. Ritorna true se ne ha chiuso almeno uno (altrimenti Invio resta alla chat). */
  onMoveConfirm?: () => boolean;
  /** Solo GM. `size` in celle. */
  onResizeToken?: (id: string, size: number) => void;
  /** Solo GM. Gradi 0..360. */
  onRotateToken?: (id: string, rotation: number) => void;
  onSelectionChange?: (ids: readonly string[]) => void;
  onViewportChange?: (viewport: Viewport) => void;
  /** Solo GM: il pennello della nebbia e' stato rilasciato. */
  onFogShape?: (shape: FogShape, mode: FogMode) => void;
  /** Solo GM, strumento terreno: "copri" aggiunge terreno difficile nell'area, "rivela" lo toglie. */
  onTerrainShape?: (shape: FogShape, mode: FogMode) => void;
  /** Solo GM, strumento luce: il pennello dipinge il livello scelto (intensa, penombra, buio). */
  onLightShape?: (shape: FogShape, level: LightLevel) => void;
  /** Solo GM: nuovo muro o porta (estremi gia' agganciati). */
  onWallAdd?: (a: Point, b: Point, door: boolean) => void;
  /** Solo GM: modifica di un muro (estremo spostato, porta aperta/chiusa). */
  onWallUpdate?: (id: string, patch: WallPatch) => void;
  onWallRemove?: (id: string) => void;
  /** Muro selezionato nello strumento muri (`null` = nessuno). */
  onWallSelect?: (id: string | null) => void;
}
