import { randomUUID } from "node:crypto";
import { afterEach, describe, expect, it } from "vitest";
import type { ServerMessage } from "@lanterna/shared";
import { MAIN, hello, populate, command, createTable, token, type Table } from "../test/campaign.js";
import { createTestApp, type TestContext } from "../test/helpers.js";
import { WsClient, listen } from "../test/ws.js";

/**
 * Aree d'incantesimo (M11) con WebSocket reali: il GM lancia un'area, i proprietari dei token dentro ricevono
 * `save.prompt` (solo i propri), il giocatore non può lanciare, i token senza proprietario non avvisano nessuno.
 */

let ctx: TestContext | undefined;
let clients: WsClient[] = [];

afterEach(async () => {
  for (const c of clients) c.ws.terminate();
  clients = [];
  await ctx?.close();
  ctx = undefined;
});

interface Setup {
  t: Table;
  gm: WsClient;
  p1: WsClient;
  p2: WsClient;
}

async function setup(): Promise<Setup> {
  ctx = await createTestApp();
  const t = await createTable(ctx);
  const port = await listen(ctx);
  const gm = await WsClient.connect(port, { cookie: t.gm.cookie });
  clients.push(gm);
  await hello(gm, t.campaignId);
  await populate(gm, t);
  // Eroe1 (p1) in (105,105) e Eroe2 (p2) in (245,105): dentro il cerchio centrato in (150,105), r 110.
  // tok-far (p1) è lontano; l'ogre nascosto non ha proprietario.
  const far = token("tok-far", { ownerUserId: t.p1.id, kind: "pc", name: "Lontano", x: 900, y: 900 });
  expect((await command(gm, { type: "token.create", token: far })).type).toBe("ack");
  const p1 = await WsClient.connect(port, { cookie: t.p1.cookie });
  const p2 = await WsClient.connect(port, { cookie: t.p2.cookie });
  clients.push(p1, p2);
  await hello(p1, t.campaignId);
  await hello(p2, t.campaignId);
  return { t, gm, p1, p2 };
}

const circle = { kind: "circle", x: 150, y: 105, radius: 110 };
const cast = (over: Record<string, unknown> = {}) => ({
  type: "area.cast",
  sceneId: MAIN,
  shape: circle,
  spell: "Palla di fuoco",
  ability: "dex",
  dc: 14,
  ...over,
});

/** Invia un messaggio con requestId e attende la sua risposta (ack o error). */
async function request(c: WsClient, msg: Record<string, unknown>) {
  const requestId = randomUUID();
  c.send({ ...msg, requestId });
  return c.next<Extract<ServerMessage, { type: "ack" | "error" }>>((m) => (m.type === "ack" || m.type === "error") && m.requestId === requestId);
}

const prompts = (c: WsClient) => c.messages.filter((m): m is Extract<ServerMessage, { type: "save.prompt" }> => m.type === "save.prompt");
const pause = () => new Promise((r) => setTimeout(r, 150));

describe("area d'incantesimo (area.cast)", () => {
  it("il GM lancia: ogni proprietario dentro l'area riceve solo il proprio tiro salvezza", async () => {
    const s = await setup();
    const r = await request(s.gm, cast());
    expect(r.type).toBe("ack");

    const forP1 = await s.p1.next<Extract<ServerMessage, { type: "save.prompt" }>>((m) => m.type === "save.prompt");
    expect(forP1).toMatchObject({ tokenId: "tok-p1", spell: "Palla di fuoco", ability: "dex", dc: 14, sheetId: null, sceneId: MAIN });
    const forP2 = await s.p2.next<Extract<ServerMessage, { type: "save.prompt" }>>((m) => m.type === "save.prompt");
    expect(forP2.tokenId).toBe("tok-p2");
    await pause();

    // p1 non riceve quello di p2 né quello del token lontano; p2 non riceve quello di p1.
    expect(prompts(s.p1).map((m) => m.tokenId)).toEqual(["tok-p1"]);
    expect(prompts(s.p2).map((m) => m.tokenId)).toEqual(["tok-p2"]);
    // Il GM non possiede token dentro l'area: nessun avviso; l'ogre senza proprietario nemmeno.
    expect(prompts(s.gm)).toHaveLength(0);
    expect(s.p1.traffic()).not.toContain("tok-hidden-ogre");
    expect(s.p2.traffic()).not.toContain("tok-hidden-ogre");
  });

  it("il giocatore non può lanciare un'area: FORBIDDEN e nessun avviso", async () => {
    const s = await setup();
    const r = await request(s.p1, cast());
    expect(r).toMatchObject({ type: "error", code: "FORBIDDEN" });
    await pause();
    expect(prompts(s.p1)).toHaveLength(0);
    expect(prompts(s.p2)).toHaveLength(0);
  });

  it("forme che non sono aree, CD o abilità non validi: INVALID e nessun avviso", async () => {
    const s = await setup();
    const ping = await request(s.gm, cast({ shape: { kind: "ping", x: 150, y: 105 } }));
    expect(ping).toMatchObject({ type: "error", code: "INVALID" });
    const badDc = await request(s.gm, cast({ dc: 0 }));
    expect(badDc).toMatchObject({ type: "error", code: "INVALID" });
    const badAbility = await request(s.gm, cast({ ability: "luck" }));
    expect(badAbility).toMatchObject({ type: "error", code: "INVALID" });
    await pause();
    expect(prompts(s.p1)).toHaveLength(0);
    expect(prompts(s.p2)).toHaveLength(0);
  });

  it("una forma fuori dalla mappa o una scena inesistente sono rifiutate", async () => {
    const s = await setup();
    const off = await request(s.gm, cast({ shape: { kind: "circle", x: 5000, y: 5000, radius: 10 } }));
    expect(off.type).toBe("error");
    const missing = await request(s.gm, cast({ sceneId: "scn-nope" }));
    expect(missing).toMatchObject({ type: "error", code: "NOT_FOUND" });
    await pause();
    expect(prompts(s.p1)).toHaveLength(0);
  });
});
