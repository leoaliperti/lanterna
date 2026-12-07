import { describe, expect, it } from "vitest";
import { movementCost, segmentsCross, type MoveScene } from "./movement.js";
import type { Wall } from "./walls.js";

const scene: MoveScene = { grid: { cellSize: 50, offsetX: 0, offsetY: 0 }, width: 500, height: 500 };
const center = (c: number, r: number) => ({ x: c * 50 + 25, y: r * 50 + 25 });
const wall = (x1: number, y1: number, x2: number, y2: number, door = false, open = false): Wall => ({ id: `w${x1}${y1}${x2}${y2}`, sceneId: "s", x1, y1, x2, y2, door, open });

describe("costo di movimento", () => {
  it("un passo in linea costa 1 cella, la diagonale 1,5", () => {
    expect(movementCost(center(2, 2), center(3, 2), scene, [])).toBe(1);
    expect(movementCost(center(2, 2), center(3, 3), scene, [])).toBe(1.5);
    expect(movementCost(center(2, 2), center(5, 2), scene, [])).toBe(3);
    // 2 diagonali = 3 celle; oppure 4 passi retti: il percorso migliore è quello con la diagonale.
    expect(movementCost(center(0, 0), center(2, 2), scene, [])).toBe(3);
  });

  it("gira attorno a un muro: il costo è il percorso, non la linea d'aria", () => {
    // Muro verticale in colonna 2, righe 0..4; mappa di 10 righe: si gira dal basso, tra le righe 5..9.
    const scene10: MoveScene = { grid: { cellSize: 50, offsetX: 0, offsetY: 0 }, width: 500, height: 500 };
    const walls = [wall(125, 0, 125, 250)]; // colonna 2, da y=0 a y=250 (righe 0..4)
    const direct = movementCost(center(1, 2), center(3, 2), scene10, []);
    const around = movementCost(center(1, 2), center(3, 2), scene10, walls);
    expect(direct).toBe(2);
    expect(around).toBeGreaterThan(direct!);
  });

  it("un muro che chiude tutto il passaggio blocca il movimento", () => {
    const walls = [wall(125, 0, 125, 500)];
    expect(movementCost(center(1, 2), center(3, 2), scene, walls)).toBeNull();
  });

  it("una porta chiusa blocca, una porta aperta no", () => {
    const closed = [wall(125, 0, 125, 500, true, false)];
    const open = [wall(125, 0, 125, 500, true, true)];
    expect(movementCost(center(1, 2), center(3, 2), scene, closed)).toBeNull();
    expect(movementCost(center(1, 2), center(3, 2), scene, open)).toBe(2);
  });

  it("il terreno difficile costa il doppio", () => {
    const difficult = [2, 2];
    expect(movementCost(center(1, 2), center(3, 2), scene, [], difficult)).toBe(3); // entra in (2,2) costa 2, poi (3,2) costa 1
  });

  it("fuori dalla mappa non c'è percorso", () => {
    expect(movementCost(center(0, 0), { x: 9000, y: 0 }, scene, [])).toBeNull();
  });
});

describe("segmenti", () => {
  it("riconosce incroci e tocchi", () => {
    expect(segmentsCross({ x: 0, y: 0 }, { x: 10, y: 10 }, { x: 0, y: 10 }, { x: 10, y: 0 })).toBe(true);
    expect(segmentsCross({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 0, y: 5 }, { x: 10, y: 5 })).toBe(false);
    expect(segmentsCross({ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 5, y: 0 }, { x: 5, y: 9 })).toBe(true);
  });
});

describe("movimento del giocatore in combattimento", () => {
  // Stato minimo: una scena 500x500, un token di un giocatore (p1) al centro (25,25) = cella (0,0), in turno.
  const base = () => {
    const sceneObj = { id: "s", name: "S", map: null, width: 500, height: 500, grid: { cellSize: 50, offsetX: 0, offsetY: 0, color: "#fff", opacity: 0.3, visible: true, snap: true }, scale: { unitsPerCell: 5, unit: "ft" } };
    const tok = { id: "t", sceneId: "s", name: "PG", imageUrl: null, x: 25, y: 25, size: 1, rotation: 0, ownerUserId: "p1", kind: "pc" as const, hidden: false, conditions: [], health: null, gmNotes: "", speed: 30 };
    return { scenes: [sceneObj], tokens: [tok], combats: [{ sceneId: "s", started: true, round: 1, turnId: "pa", step: 0, maxStep: 0, participants: [{ id: "pa", tokenId: "t", name: null, initiative: 10, hidden: false, hideInitiative: false }] }] };
  };
  it("il giocatore nel suo turno si muove entro la velocità (6 celle con 30 piedi, scala 5 ft a cella)", async () => {
    const { applyCommand } = await import("./reducer.js");
    const { P1 } = await import("./fixtures.test-utils.js");
    const st = { ...(await import("./fixtures.test-utils.js")).baseState(), ...base(), activeSceneId: "s" } as never;
    const ok = applyCommand(st, { type: "token.move", tokenId: "t", x: 25 + 50 * 6, y: 25, snap: false }, P1);
    expect(ok.ok).toBe(true);
    const far = applyCommand(st, { type: "token.move", tokenId: "t", x: 25 + 50 * 7, y: 25, snap: false }, P1);
    expect(far.ok).toBe(false);
  });
});
