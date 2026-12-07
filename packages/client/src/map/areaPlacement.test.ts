import { describe, expect, it, vi } from "vitest";
import { MapController, type PointerInput } from "./controller";
import type { MapScene, MapToken } from "./types";

const tok = (id: string, x: number, y: number): MapToken => ({ id, x, y, size: 1, rotation: 0, kind: "character" });

function scene(): MapScene {
  return {
    background: { url: "x.png", width: 1000, height: 800 },
    grid: { cellSize: 50, color: "#ffffff", opacity: 0.3, offsetX: 0, offsetY: 0, snap: true },
    scale: { unitsPerCell: 5, unitLabel: "piedi" },
    tokens: [tok("a", 125, 125), tok("b", 325, 125)],
    role: "gm",
    movableTokenIds: ["a", "b"],
  };
}

function setup() {
  const c = new MapController();
  const h = {
    onAreaPlace: vi.fn(),
    onAreaConfirm: vi.fn(),
    onAreaCancel: vi.fn(),
    onSelectionChange: vi.fn(),
  };
  c.handlers = h;
  c.init({ x: 0, y: 0, scale: 1 });
  c.setSize(1000, 800);
  c.setScene(scene());
  return { c, h };
}

const ptr = (x: number, y: number, extra: Partial<PointerInput> = {}): PointerInput => ({ id: 1, type: "mouse", button: 0, x, y, ...extra });

describe("piazzamento di un'area d'incantesimo sulla mappa", () => {
  it("il cerchio segue il puntatore (agganciato alla griglia) e il clic sinistro lo lancia", () => {
    const { c, h } = setup();
    c.setAreaPlacement({ kind: "circle", units: 10 });
    c.pointerMove(ptr(325, 225));
    expect(h.onAreaPlace).toHaveBeenLastCalledWith({ kind: "circle", x: 325, y: 225, radius: 100 });
    expect(c.shapeDraft?.shape.kind).toBe("circle");

    c.pointerDown(ptr(325, 225));
    expect(h.onAreaConfirm).toHaveBeenCalledWith({ kind: "circle", x: 325, y: 225, radius: 100 });
    // Il piazzamento resta finché il padre non lo toglie (o finché non lo si annulla).
    expect(c.areaPlacement).not.toBeNull();
    expect(h.onAreaCancel).not.toHaveBeenCalled();
  });

  it("con un solo token selezionato il cono parte da lui e punta verso il mirino", () => {
    const { c, h } = setup();
    c.setSelection(["a"]);
    c.setAreaPlacement({ kind: "cone", units: 15 });
    c.pointerMove(ptr(325, 125));
    expect(h.onAreaPlace).toHaveBeenLastCalledWith({ kind: "cone", x: 125, y: 125, direction: 0, length: 150 });
  });

  it("il clic destro e Esc annullano il piazzamento e avvisano il padre, senza lanciare", () => {
    const { c, h } = setup();
    c.setAreaPlacement({ kind: "line", units: 20 });
    c.pointerDown(ptr(225, 225, { button: 2 }));
    expect(c.areaPlacement).toBeNull();
    expect(h.onAreaCancel).toHaveBeenCalledTimes(1);
    expect(h.onAreaConfirm).not.toHaveBeenCalled();

    c.setAreaPlacement({ kind: "circle", units: 5 });
    c.keyDown("Escape");
    expect(c.areaPlacement).toBeNull();
    expect(h.onAreaCancel).toHaveBeenCalledTimes(2);
  });

  it("senza area in piazzamento il puntatore non produce anteprime d'area", () => {
    const { c, h } = setup();
    c.pointerMove(ptr(325, 225));
    expect(h.onAreaPlace).not.toHaveBeenCalled();
  });
});
