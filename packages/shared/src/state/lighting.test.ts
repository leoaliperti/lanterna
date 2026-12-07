import { describe, expect, it } from "vitest";
import { applyServerEvent } from "../protocol/client.js";
import { filterEventsFor } from "./filter.js";
import { GM, MAIN, P1, P2, PREP, baseState, expectNoLeak, token, SECRET } from "./fixtures.test-utils.js";
import { applyCommand, applyCommands } from "./reducer.js";
import { type Actor, type CampaignState } from "./schema.js";
import { viewFor, type CampaignView } from "./view.js";

/**
 * Luce per area e terreno difficile (M11): la vista del giocatore, i suoi eventi e la coerenza fra i due.
 * Scena MAIN 1400x1000, griglia da 70 px, 5 piedi per cella: scurovisione di 60 piedi = 840 px.
 */

const ok = (s: CampaignState, cmd: Record<string, unknown>, actor: Actor = GM) => {
  const r = applyCommand(s, cmd, actor);
  if (!r.ok) throw new Error(`${String(cmd.type)}: ${r.error.code} ${r.error.message}`);
  return r;
};

// Un rettangolo più grande della scena: la griglia conta le celle dal centro, e l'ultima riga è a metà.
const DARK_ALL = { type: "light.paint", sceneId: MAIN, shape: { kind: "rect", x: -100, y: -100, width: 1700, height: 1400 }, level: "dark" };

/** Stato con nebbia rivelata su MAIN, un token lontano di P1 nell'angolo e (opzionale) scurovisione per P1. */
function world(darkvision = 0): CampaignState {
  const s = baseState();
  const withVision = (t: (typeof s.tokens)[number]) =>
    t.id === "tok-p1" ? { ...t, vision: { range: null, darkvision, bright: 0, dim: 0 } } : t;
  const st: CampaignState = {
    ...s,
    tokens: [...s.tokens.map(withVision), token("tok-far", { name: "Lontano", x: 1335, y: 965 })],
  };
  return ok(st, { type: "fog.enable", sceneId: MAIN, initial: "revealed" }).state;
}

const ids = (v: CampaignView) => (v.tokens ?? []).map((t) => t.id).sort();

describe("luce: vista del giocatore", () => {
  it("nel buio senza scurovisione il giocatore vede solo i propri token", () => {
    const s = ok(world(0), DARK_ALL).state;
    expect(ids(viewFor(s, GM))).toContain("tok-p2");
    const p1 = ids(viewFor(s, P1));
    expect(p1).toContain("tok-p1");
    expect(p1).not.toContain("tok-p2");
    expect(p1).not.toContain("tok-orc");
    expectNoLeak(JSON.stringify(viewFor(s, P1)), [SECRET.p2Hp, "Bruno-PG"]);
  });

  it("con la scurovisione il giocatore vede entro il raggio, non oltre", () => {
    const s = ok(world(60), DARK_ALL).state; // 60 piedi = 840 px dal suo token (35,35)
    const p1 = ids(viewFor(s, P1));
    expect(p1).toContain("tok-p2"); // a 140 px
    expect(p1).toContain("tok-orc"); // a ~396 px
    expect(p1).not.toContain("tok-far"); // a ~1900 px
  });

  it("una luce chiara nel buio fa vedere i token che ci stanno dentro", () => {
    let s = ok(world(0), DARK_ALL).state;
    expect(ids(viewFor(s, P1))).not.toContain("tok-far");
    s = ok(s, { type: "light.paint", sceneId: MAIN, shape: { kind: "rect", x: 1260, y: 880, width: 140, height: 140 }, level: "bright" }).state;
    expect(ids(viewFor(s, P1))).toContain("tok-far");
  });

  it("senza luce la nebbia non cambia: il giocatore vede tutto come prima", () => {
    const s = world(0);
    expect(ids(viewFor(s, P1))).toEqual(expect.arrayContaining(["tok-far", "tok-orc", "tok-p2"]));
    expect(viewFor(s, GM).lights).toBeUndefined();
  });

  it("la luce arriva solo al GM", () => {
    const s = ok(world(0), DARK_ALL).state;
    expect(viewFor(s, GM).lights?.map((l) => l.sceneId)).toEqual([MAIN]);
    expect(viewFor(s, P1).lights).toBeUndefined();
    expectNoLeak(JSON.stringify(viewFor(s, P1)), ['"dark"', '"geometry"']);
  });
});

describe("luce: eventi per utente coerenti con la vista", () => {
  it("un comando di luce fa comparire e scomparire i token come la vista ricalcolata", () => {
    const before = ok(world(0), DARK_ALL).state;
    const r = ok(before, { type: "light.paint", sceneId: MAIN, shape: { kind: "rect", x: 100, y: 0, width: 140, height: 70 }, level: "bright" });
    const after = r.state;
    const v = viewFor(before, P1);
    const events = filterEventsFor(r.changes, P1);
    const replayed = events.reduce(applyServerEvent, v);
    expect(ids(replayed)).toEqual(ids(viewFor(after, P1)));
    expect(ids(replayed)).toContain("tok-p2");
    // Il GM riceve la luce; il giocatore nessun evento di luce.
    expect(filterEventsFor(r.changes, P1).some((e) => e.type === "light.updated")).toBe(false);
    expect(filterEventsFor(r.changes, GM).some((e) => e.type === "light.updated")).toBe(true);
  });

  it("un movimento del token del giocatore aggiorna la vista degli altri token nel buio", () => {
    const before = ok(world(60), DARK_ALL).state;
    const r = ok(before, { type: "token.move", tokenId: "tok-p1", x: 1335, y: 965 }, P1);
    const replayed = filterEventsFor(r.changes, P1).reduce(applyServerEvent, viewFor(before, P1));
    expect(ids(replayed)).toEqual(ids(viewFor(r.state, P1)));
    expect(ids(replayed)).not.toContain("tok-p2");
    expect(ids(replayed)).toContain("tok-far");
  });

  it("togliere la luce rende visibili di nuovo i token (evento di creazione)", () => {
    const before = ok(world(0), DARK_ALL).state;
    const r = ok(before, { type: "light.restore", sceneId: MAIN, layer: null });
    const replayed = filterEventsFor(r.changes, P1).reduce(applyServerEvent, viewFor(before, P1));
    expect(ids(replayed)).toEqual(ids(viewFor(r.state, P1)));
    expect(ids(replayed)).toContain("tok-p2");
    expect(filterEventsFor(r.changes, P1).some((e) => e.type === "token.created")).toBe(true);
  });

  it("i comandi di luce sono annullabili esattamente (inverso)", () => {
    const before = world(0);
    const r = ok(before, DARK_ALL);
    const back = ok(r.state, r.inverse[0] as unknown as Record<string, unknown>);
    expect({ ...back.state, version: 0 }).toEqual({ ...before, version: 0 });
  });
});

describe("terreno difficile: chi lo vede", () => {
  const paint = (s: CampaignState) => ok(s, { type: "terrain.paint", sceneId: MAIN, paint: true, cells: [0, 0, 2, 0] }).state;

  it("il GM vede sempre il terreno; il giocatore con visibilità 'tutti' lo vede", () => {
    const s = paint(world(0));
    expect(viewFor(s, GM).scenes[0]?.difficult).toEqual([0, 0, 2, 0]);
    expect(viewFor(s, P1).scenes[0]?.difficult).toEqual([0, 0, 2, 0]);
  });

  it("visibilità 'solo GM': il giocatore riceve lista vuota e nessun dettaglio della scelta", () => {
    const s = ok(paint(world(0)), { type: "terrain.setVisibility", sceneId: MAIN, visibility: { kind: "gm" } }).state;
    expect(viewFor(s, GM).scenes[0]?.difficultVisibility).toEqual({ kind: "gm" });
    expect(viewFor(s, P1).scenes[0]?.difficult).toEqual([]);
    expect(viewFor(s, P1).scenes[0]).not.toHaveProperty("difficultVisibility");
  });

  it("visibilità per giocatori scelti: solo quelli indicati lo vedono", () => {
    const s = ok(paint(world(0)), { type: "terrain.setVisibility", sceneId: MAIN, visibility: { kind: "players", userIds: ["p2"] } }).state;
    expect(viewFor(s, P1).scenes[0]?.difficult).toEqual([]);
    expect(viewFor(s, P2).scenes[0]?.difficult).toEqual([0, 0, 2, 0]);
  });

  it("il terreno non rivela la nebbia: una cella coperta non arriva al giocatore", () => {
    let s = paint(world(0));
    s = ok(s, { type: "fog.cover", sceneId: MAIN, shape: { kind: "rect", x: 0, y: 0, width: 100, height: 100 }, target: { kind: "all" } }).state;
    expect(viewFor(s, P1).scenes[0]?.difficult).toEqual([2, 0]);
    expect(viewFor(s, GM).scenes[0]?.difficult).toEqual([0, 0, 2, 0]);
  });

  it("la visibilità del terreno è annullabile esattamente", () => {
    const before = paint(world(0));
    const r = ok(before, { type: "terrain.setVisibility", sceneId: MAIN, visibility: { kind: "gm" } });
    const back = ok(r.state, r.inverse[0] as unknown as Record<string, unknown>);
    expect({ ...back.state, version: 0 }).toEqual({ ...before, version: 0 });
  });

  it("il terreno difficile di una scena con luce arriva al giocatore come evento coerente", () => {
    const before = ok(world(0), DARK_ALL).state;
    const r = ok(before, { type: "terrain.setVisibility", sceneId: MAIN, visibility: { kind: "gm" } });
    const replayed = filterEventsFor(r.changes, P1).reduce(applyServerEvent, viewFor(before, P1));
    expect(replayed.scenes[0]?.difficult).toEqual(viewFor(r.state, P1).scenes[0]?.difficult);
  });
});

describe("controlli di permesso (solo GM)", () => {
  const commands: Record<string, unknown>[] = [
    { type: "light.paint", sceneId: MAIN, shape: { kind: "rect", x: 0, y: 0, width: 10, height: 10 }, level: "dark" },
    { type: "light.restore", sceneId: MAIN, layer: null },
    { type: "terrain.setVisibility", sceneId: MAIN, visibility: { kind: "all" } },
  ];
  for (const actor of [P1, P2]) {
    it(`${actor.userId} (giocatore) riceve FORBIDDEN su ogni comando di luce e terreno`, () => {
      const s = world(0);
      for (const cmd of commands) {
        const r = applyCommand(s, cmd, actor);
        expect(r.ok, String(cmd.type)).toBe(false);
        if (!r.ok) expect(r.error.code, String(cmd.type)).toBe("FORBIDDEN");
      }
    });
  }
  it("un estraneo (non membro) riceve FORBIDDEN prima di guardare la scena", () => {
    const stranger: Actor = { userId: "stranger", role: "player" };
    const r = applyCommand(world(0), { type: "light.paint", sceneId: "scena-che-non-esiste", shape: { kind: "rect", x: 0, y: 0, width: 1, height: 1 }, level: "dark" }, stranger);
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.error.code).toBe("FORBIDDEN");
  });
});

describe("luce: stato canonico", () => {
  it("pennellare luce intensa su una scena senza luce non cambia nulla", () => {
    const s = world(0);
    const r = applyCommand(s, { type: "light.paint", sceneId: MAIN, shape: { kind: "rect", x: 0, y: 0, width: 100, height: 100 }, level: "bright" }, GM);
    expect(r.ok && r.state.version).toBe(s.version);
  });

  it("tornare alla luce intensa su tutto toglie il livello (nessun campo vuoto)", () => {
    const dark = ok(world(0), DARK_ALL).state;
    const back = ok(dark, { type: "light.paint", sceneId: MAIN, shape: { kind: "rect", x: -100, y: -100, width: 1700, height: 1400 }, level: "bright" }).state;
    expect("lights" in back).toBe(false);
  });

  it("eliminare la scena con luce toglie la luce e si annulla", () => {
    const s = ok(world(0), { type: "light.paint", sceneId: PREP, shape: { kind: "rect", x: 0, y: 0, width: 200, height: 200 }, level: "dark" }).state;
    const r = ok(s, { type: "scene.delete", sceneId: PREP });
    expect(r.state.lights).toBeUndefined();
    const back = applyCommands(r.state, r.inverse as Record<string, unknown>[], GM);
    expect(back.ok).toBe(true);
    if (back.ok) expect(back.state.lights?.map((l) => l.sceneId)).toEqual([PREP]);
  });
});
