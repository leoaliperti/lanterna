import { randomUUID } from "node:crypto";
import { rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import type { Command, CampaignView, ServerMessage } from "@lanterna/shared";
import { command, createTable, hello, populate, scene, MAIN, type Table } from "../test/campaign.js";
import { createTestApp, type TestContext } from "../test/helpers.js";
import { WsClient, listen, settle } from "../test/ws.js";

/**
 * Luce per area (M11) con WebSocket reali: il giocatore non riceve i token nel buio senza scurovisione,
 * riceve il token che una luce chiara rende visibile, e la luce sopravvive al riavvio.
 * Scena MAIN (1400x1000, griglia 70 px). tok-p1 (owner p1) in (105,105), tok-p2 (owner p2) in (245,105).
 */

let ctx: TestContext | undefined;
let clients: WsClient[] = [];
const extra: string[] = [];

afterEach(async () => {
  for (const c of clients) c.close();
  clients = [];
  await ctx?.close();
  ctx = undefined;
  for (const p of extra.splice(0)) rmSync(p, { recursive: true, force: true });
});

const DARK_ALL = { type: "light.paint", sceneId: MAIN, shape: { kind: "rect", x: -100, y: -100, width: 1700, height: 1400 }, level: "dark" } as const;

async function setup(persistent?: { dbPath: string; uploadDir: string }) {
  ctx = await createTestApp({}, undefined, persistent);
  const t: Table = await createTable(ctx);
  const port = await listen(ctx);
  const gm = await WsClient.connect(port, { cookie: t.gm.cookie });
  clients.push(gm);
  await hello(gm, t.campaignId);
  await populate(gm, t);
  for (const c of [
    { type: "fog.enable", sceneId: MAIN, initial: "revealed" },
    DARK_ALL,
  ] as Command[]) {
    const r = await command(gm, c);
    expect(r.type, `${c.type}: ${JSON.stringify(r)}`).toBe("ack");
  }
  const p1 = await WsClient.connect(port, { cookie: t.p1.cookie });
  const p2 = await WsClient.connect(port, { cookie: t.p2.cookie });
  clients.push(p1, p2);
  const s1 = await hello(p1, t.campaignId);
  const s2 = await hello(p2, t.campaignId);
  if (s1.type !== "snapshot" || s2.type !== "snapshot") throw new Error("snapshot atteso");
  return { t, port, gm, p1, p2, v1: s1.view as CampaignView, v2: s2.view as CampaignView };
}

describe("luce: dati per giocatore via WebSocket", () => {
  it("nel buio ciascuno vede solo i propri token, il GM tutti", async () => {
    const { t, gm, v1, v2 } = await setup();
    expect(v1.tokens.map((x) => x.id)).toEqual(["tok-p1"]);
    expect(v2.tokens.map((x) => x.id)).toEqual(["tok-p2"]);
    expect(v1.lights).toBeUndefined();
    const g = await hello(gm, t.campaignId);
    expect(g.type === "snapshot" && g.view.lights?.map((l) => l.sceneId)).toEqual([MAIN]);
  });

  it("una luce chiara sul token di p2 lo fa comparire a p1 con un evento di creazione", async () => {
    const { gm, p1 } = await setup();
    const before = p1.messages.length;
    const r = await command(gm, {
      type: "light.paint",
      sceneId: MAIN,
      shape: { kind: "rect", x: 210, y: 70, width: 70, height: 70 },
      level: "bright",
    });
    expect(r.type).toBe("ack");
    await settle();
    const deltas = p1.messages.slice(before).filter((m): m is Extract<ServerMessage, { type: "delta" }> => m.type === "delta");
    const created = deltas.flatMap((d) => d.events).filter((e) => e.type === "token.created");
    expect(created.map((e) => (e.type === "token.created" ? e.token.id : ""))).toContain("tok-p2");
    // Il giocatore non riceve mai la luce.
    expect(p1.frames.join("\n")).not.toContain('"lights"');
    expect(p1.frames.join("\n")).not.toContain("light.updated");
  });
});

describe("luce: tessere della mappa coerenti con ciò che si vede", () => {
  it("la tessera nel buio non si scarica; quella illuminata sì", async () => {
    const { t, gm, p1 } = await setup();
    const { PNG } = await import("pngjs");
    const { multipart } = await import("../test/images.js");
    const { ORIGIN } = await import("../test/helpers.js");
    const png = new PNG({ width: 1400, height: 1000 });
    png.data.fill(180);
    const body = multipart(PNG.sync.write(png), "m.png", "image/png");
    const up = await ctx!.app.inject({ method: "POST", url: "/uploads/map", headers: { ...body.headers, origin: ORIGIN, cookie: t.gm.cookie }, payload: body.payload });
    expect(up.statusCode).toBe(201);
    const map = up.json() as { assetId: string; url: string };
    expect((await command(gm, { type: "scene.update", sceneId: MAIN, patch: { map: { assetId: map.assetId, url: map.url } } })).type).toBe("ack");
    expect((await command(gm, { type: "light.paint", sceneId: MAIN, shape: { kind: "rect", x: 0, y: 0, width: 140, height: 140 }, level: "bright" })).type).toBe("ack");
    const tile = (col: number, row: number) =>
      ctx!.app.inject({ method: "GET", url: `/campaigns/${t.campaignId}/scenes/${MAIN}/tiles/${col}/${row}`, headers: { cookie: t.p1.cookie } });
    expect((await tile(0, 0)).statusCode).toBe(200);
    expect((await tile(2, 1)).statusCode).toBe(404);
    void p1;
  });
});

describe("luce: riavvio", () => {
  it("la luce resta dopo il riavvio del server", async () => {
    const dbPath = join(tmpdir(), `lanterna-light-${randomUUID()}.db`);
    const uploadDir = join(tmpdir(), `lanterna-light-up-${randomUUID()}`);
    extra.push(uploadDir, dbPath, `${dbPath}-wal`, `${dbPath}-shm`);
    const persistent = { dbPath, uploadDir };
    const { t, gm } = await setup(persistent);
    const before = ctx!.app.realtime.stateOf(t.campaignId)!.state;
    expect(before.lights?.length).toBe(1);
    for (const c of clients) c.close();
    clients = [];
    await ctx!.close();
    ctx = await createTestApp({}, undefined, persistent);
    const after = ctx.app.realtime.stateOf(t.campaignId)!.state;
    expect(after.lights).toEqual(before.lights);
    void gm;
  });
});
