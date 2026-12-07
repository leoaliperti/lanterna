import { describe, expect, it } from "vitest";
import { GM, P1, P2, baseState } from "./fixtures.test-utils.js";
import { UNCONSCIOUS_CONDITION } from "./combat.js";
import { applyCommand } from "./reducer.js";
import { createHistory, execute, undo } from "./history.js";
import type { CampaignState } from "./schema.js";

/** Scena 500x500 (10x10 celle da 50 px, 5 piedi a cella); token del giocatore P1 nella cella (0,0), turno suo. */
function fight(over: { speed?: number; conditions?: unknown[]; dashed?: boolean; moved?: number; started?: boolean; turnId?: string } = {}): CampaignState {
  const s = baseState();
  const scene = {
    id: "s",
    name: "S",
    map: null,
    width: 500,
    height: 500,
    grid: { cellSize: 50, offsetX: 0, offsetY: 0, color: "#fff", opacity: 0.3, visible: true, snap: true },
    scale: { unitsPerCell: 5, unit: "ft" },
  };
  const tok = {
    id: "t",
    sceneId: "s",
    name: "PG",
    imageUrl: null,
    x: 25,
    y: 25,
    size: 1,
    rotation: 0,
    ownerUserId: P1.userId,
    kind: "pc",
    hidden: false,
    conditions: over.conditions ?? [],
    health: null,
    gmNotes: "",
    speed: over.speed ?? 30,
  };
  const pa = {
    id: "pa",
    tokenId: "t",
    name: null,
    initiative: 10,
    hidden: false,
    hideInitiative: false,
    ...(over.moved !== undefined ? { moved: over.moved } : {}),
    ...(over.dashed ? { dashed: true } : {}),
  };
  return {
    ...s,
    activeSceneId: "s",
    scenes: [scene],
    tokens: [tok],
    combats: [{ sceneId: "s", started: over.started ?? true, round: 1, turnId: over.turnId ?? "pa", step: 0, maxStep: 0, participants: [pa] }],
  } as unknown as CampaignState;
}

const moveTo = (s: CampaignState, cells: number, row = 0, actor = P1) =>
  applyCommand(s, { type: "token.move", tokenId: "t", x: 25 + 50 * cells, y: 25 + 50 * row, snap: false }, actor);

describe("movimento del giocatore in combattimento", () => {
  it("entro la velocità si muove, e il movimento fatto si conta sul partecipante", () => {
    const r = moveTo(fight(), 4);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.state.combats?.[0]?.participants[0]?.moved).toBe(4);
    // Altri 2 passi: 6 in tutto, la velocità di 30 piedi (6 celle).
    const more = applyCommand(r.state, { type: "token.move", tokenId: "t", x: 25 + 50 * 6, y: 25, snap: false }, P1);
    expect(more.ok).toBe(true);
  });

  it("oltre la velocità il movimento è rifiutato, anche in più passi", () => {
    const r = moveTo(fight({ moved: 5 }), 3);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("INVALID");
  });

  it("la diagonale costa 1,5: con 6 celle di velocità si arriva a 4 celle in diagonale", () => {
    expect(moveTo(fight(), 4, 4).ok).toBe(true); // 4 diagonali = 6 celle
    expect(moveTo(fight(), 5, 5).ok).toBe(false); // 5 diagonali = 7,5
  });

  it("lo scatto raddoppia la velocità per il turno", () => {
    // 30 piedi = 6 celle; con lo scatto 12. La scena è larga 10 celle: 9 passi in linea.
    expect(moveTo(fight(), 9).ok).toBe(false);
    expect(moveTo(fight({ dashed: true }), 9).ok).toBe(true);
  });

  it("non si muove fuori dal proprio turno", () => {
    const r = moveTo(fight({ turnId: "altro" }), 1);
    expect(r.ok).toBe(false);
  });

  it("un muro che blocca il passo non si attraversa", () => {
    const s = fight();
    const withWall = { ...s, walls: [{ id: "w", sceneId: "s", x1: 75, y1: 0, x2: 75, y2: 500, door: false, open: false }] } as unknown as CampaignState;
    const r = moveTo(withWall, 2);
    expect(r.ok).toBe(false);
  });

  it("il privo di sensi non si muove nel suo turno", () => {
    const r = moveTo(fight({ conditions: [{ id: UNCONSCIOUS_CONDITION.id, name: UNCONSCIOUS_CONDITION.name }] }), 1);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("FORBIDDEN");
  });

  it("il GM non ha limiti", () => {
    const r = applyCommand(fight({ moved: 6, turnId: "pa" }), { type: "token.move", tokenId: "t", x: 25 + 50 * 9, y: 25, snap: false }, GM);
    expect(r.ok).toBe(true);
  });

  it("fuori dal combattimento non ci sono limiti", () => {
    expect(moveTo(fight({ started: false }), 9).ok).toBe(true);
  });

  it("il movimento si azzera quando inizia il turno successivo", () => {
    const s = fight({ moved: 6 });
    const next = applyCommand({ ...s, combats: [{ ...s.combats![0]!, participants: [s.combats![0]!.participants[0]!, { id: "pb", tokenId: null, name: "Altro", initiative: 5, hidden: false, hideInitiative: false }] }] } as unknown as CampaignState, { type: "combat.next", sceneId: "s" }, GM);
    expect(next.ok).toBe(true);
    if (!next.ok) return;
    const back = applyCommand(next.state, { type: "combat.next", sceneId: "s" }, GM);
    expect(back.ok).toBe(true);
    if (!back.ok) return;
    const pa = back.state.combats![0]!.participants.find((p) => p.id === "pa")!;
    expect(pa.moved ?? 0).toBe(0);
  });

  it("il giocatore scatta nel suo turno; fuori dal turno no", () => {
    const s = fight();
    const dash = applyCommand(s, { type: "combat.dash", sceneId: "s", participantId: "pa" }, P1);
    expect(dash.ok).toBe(true);
    if (!dash.ok) return;
    expect(dash.state.combats![0]!.participants[0]!.dashed).toBe(true);
    const other = applyCommand(fight({ turnId: "altro" }), { type: "combat.dash", sceneId: "s", participantId: "pa" }, P1);
    expect(other.ok).toBe(false);
    const stranger = applyCommand(s, { type: "combat.dash", sceneId: "s", participantId: "pa" }, P2);
    expect(stranger.ok).toBe(false);
  });

  it("annullare il proprio movimento riporta il token e il conteggio, senza rifare il controllo di velocità", () => {
    const h1 = execute(fight(), createHistory(), { type: "token.move", tokenId: "t", x: 25 + 50 * 4, y: 25, snap: false }, P1);
    expect(h1.ok).toBe(true);
    if (!h1.ok) return;
    const u = undo(h1.state, h1.history, P1);
    expect(u.ok).toBe(true);
    if (!u.ok) return;
    const t = u.state.tokens.find((x) => x.id === "t")!;
    expect(t.x).toBe(25);
    expect(u.state.combats![0]!.participants[0]!.moved ?? 0).toBe(0);
  });
});

describe("terreno difficile", () => {
  it("togliere le celle le rimuove, e l'inverso le rimette", () => {
    const painted = applyCommand(fight(), { type: "terrain.paint", sceneId: "s", paint: true, cells: [1, 0, 2, 0] }, GM);
    if (!painted.ok) throw new Error("paint");
    const erased = applyCommand(painted.state, { type: "terrain.paint", sceneId: "s", paint: false, cells: [1, 0] }, GM);
    if (!erased.ok) throw new Error("erase");
    expect(erased.state.scenes[0]!.difficult).toEqual([2, 0]);
  });

  it("il GM dipinge le celle e il movimento le paga il doppio", () => {
    const s = fight();
    const set = applyCommand(s, { type: "terrain.paint", sceneId: "s", paint: true, cells: [1, 0] }, GM);
    expect(set.ok).toBe(true);
    if (!set.ok) return;
    expect(set.state.scenes[0]!.difficult).toEqual([1, 0]);
    // La cella (1,0) costa 2: arrivare a (5,0) costa 2+1+1+1+1 = 6, esattamente la velocità; a (6,0) sarebbe 7.
    expect(moveTo(set.state, 2).ok).toBe(true); // costo 3
    expect(moveTo(set.state, 5).ok).toBe(true); // costo 6
    expect(moveTo(set.state, 6).ok).toBe(false); // costo 7
  });

  it("solo il GM può dipingere il terreno", () => {
    expect(applyCommand(fight(), { type: "terrain.paint", sceneId: "s", paint: true, cells: [1, 0] }, P1).ok).toBe(false);
  });

  it("annullare il terreno ripristina le celle di prima", () => {
    const s = fight();
    const r = applyCommand(s, { type: "terrain.paint", sceneId: "s", paint: true, cells: [1, 0, 2, 0] }, GM);
    if (!r.ok) throw new Error("set");
    const back = applyCommand(r.state, r.inverse[0] as never, GM);
    expect(back.ok).toBe(true);
    if (back.ok) expect(back.state.scenes[0]!.difficult).toBeUndefined();
    // Togliere e poi ridipingere le stesse celle: il risultato è lo stesso di prima.
  });
});
