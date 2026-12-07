import { afterEach, describe, expect, it } from "vitest";
import { ORIGIN, createTestApp, createUser, loginAs, type TestContext } from "../test/helpers.js";
import { addMemberAs, createCampaignAs, setRoleAs } from "../test/campaign.js";

let ctx: TestContext;
afterEach(async () => {
  await ctx?.close();
});

interface Endpoint {
  name: string;
  method: "GET" | "POST" | "PATCH" | "DELETE";
  url: (campaignId: string, userId: string) => string;
  payload?: (userId: string) => Record<string, unknown>;
  okStatus: number;
}

/** Rotte solo-admin: anonimo 401, giocatore 403, admin ok. */
const adminEndpoints: Endpoint[] = [
  { name: "elenco campagne", method: "GET", url: () => "/campaigns", okStatus: 200 },
  { name: "creazione campagna", method: "POST", url: () => "/campaigns", payload: () => ({ name: "Nuova" }), okStatus: 201 },
  { name: "elenco membri", method: "GET", url: (c) => `/campaigns/${c}/members`, okStatus: 200 },
  {
    name: "aggiunta membro",
    method: "POST",
    url: (c) => `/campaigns/${c}/members`,
    payload: (u) => ({ userId: u }),
    okStatus: 201,
  },
  { name: "rimozione membro", method: "DELETE", url: (c, u) => `/campaigns/${c}/members/${u}`, okStatus: 204 },
  {
    name: "cambio ruolo nella campagna",
    method: "PATCH",
    url: (c, u) => `/campaigns/${c}/members/${u}`,
    payload: () => ({ role: "admin" }),
    okStatus: 200,
  },
  { name: "registro di gioco", method: "GET", url: (c) => `/campaigns/${c}/game-log`, okStatus: 200 },
  // L'importazione (multipart) e la libreria hanno i loro casi di ruolo in src/archive e src/library.
  { name: "esportazione campagna", method: "GET", url: (c) => `/campaigns/${c}/export`, okStatus: 200 },
];

describe.each(adminEndpoints)("$method campagne ($name): ruoli verificati lato server", (ep) => {
  async function call(cookie: string | undefined, campaignId: string, userId: string, addFirst: boolean, gmCookie: string) {
    if (addFirst) await addMemberAs(ctx, gmCookie, campaignId, userId);
    return ctx.app.inject({
      method: ep.method,
      url: ep.url(campaignId, userId),
      headers: { origin: ORIGIN, ...(cookie ? { cookie } : {}) },
      ...(ep.payload ? { payload: ep.payload(userId) } : {}),
    });
  }

  it("anonimo: 401, giocatore: 403 (anche se membro), admin: ok", async () => {
    ctx = await createTestApp();
    const gm = await loginAs(ctx.app, "admin");
    const player = await loginAs(ctx.app, "player");
    const campaignId = await createCampaignAs(ctx, gm.cookie);
    await addMemberAs(ctx, gm.cookie, campaignId, player.user.id);
    const target = await createUser(ctx.app, "player");
    const needsMember = ep.method === "DELETE" || ep.method === "PATCH";

    expect((await call(undefined, campaignId, target.id, needsMember, gm.cookie)).statusCode).toBe(401);
    expect((await call(player.cookie, campaignId, target.id, false, gm.cookie)).statusCode).toBe(403);
    expect((await call(gm.cookie, campaignId, target.id, false, gm.cookie)).statusCode).toBe(ep.okStatus);
  });
});

describe("campagne e membri", () => {
  it("GET /campaigns/mine: solo le campagne di cui si è membri", async () => {
    ctx = await createTestApp();
    const gm = await loginAs(ctx.app, "admin");
    const player = await loginAs(ctx.app, "player");
    const a = await createCampaignAs(ctx, gm.cookie, "Alfa");
    await createCampaignAs(ctx, gm.cookie, "Beta");
    await addMemberAs(ctx, gm.cookie, a, player.user.id);

    const mine = await ctx.app.inject({ method: "GET", url: "/campaigns/mine", headers: { cookie: player.cookie } });
    expect(mine.statusCode).toBe(200);
    expect(mine.json().campaigns.map((c: { name: string }) => c.name)).toEqual(["Alfa"]);
    const anon = await ctx.app.inject({ method: "GET", url: "/campaigns/mine" });
    expect(anon.statusCode).toBe(401);
    const all = await ctx.app.inject({ method: "GET", url: "/campaigns", headers: { cookie: gm.cookie } });
    expect(all.json().campaigns).toHaveLength(2);
  });

  it("validazione: nome vuoto, campi extra, membro doppio o inesistente, ultimo GM", async () => {
    ctx = await createTestApp();
    const gm = await loginAs(ctx.app, "admin");
    const headers = { origin: ORIGIN, cookie: gm.cookie };
    for (const payload of [{ name: "" }, { name: "   " }, { name: "x", extra: 1 }, { name: "x".repeat(65) }]) {
      const r = await ctx.app.inject({ method: "POST", url: "/campaigns", headers, payload });
      expect(r.statusCode).toBe(400);
    }
    const id = await createCampaignAs(ctx, gm.cookie);
    const p = await createUser(ctx.app, "player");
    await addMemberAs(ctx, gm.cookie, id, p.id);
    const dup = await ctx.app.inject({ method: "POST", url: `/campaigns/${id}/members`, headers, payload: { userId: p.id } });
    expect(dup.statusCode).toBe(409);
    const ghost = await ctx.app.inject({ method: "POST", url: `/campaigns/${id}/members`, headers, payload: { userId: "nessuno" } });
    expect(ghost.statusCode).toBe(404);
    const noCampaign = await ctx.app.inject({ method: "POST", url: "/campaigns/nessuna/members", headers, payload: { userId: p.id } });
    expect(noCampaign.statusCode).toBe(404);
    const last = await ctx.app.inject({ method: "DELETE", url: `/campaigns/${id}/members/${gm.user.id}`, headers });
    expect(last.statusCode).toBe(409);
    const members = await ctx.app.inject({ method: "GET", url: `/campaigns/${id}/members`, headers });
    expect(members.json().members).toEqual([
      { userId: gm.user.id, displayName: "admin", role: "admin" },
      { userId: p.id, displayName: "player", role: "player" },
    ]);
  });

  it("senza Origin le modifiche sono rifiutate (CSRF)", async () => {
    ctx = await createTestApp();
    const gm = await loginAs(ctx.app, "admin");
    const r = await ctx.app.inject({ method: "POST", url: "/campaigns", headers: { cookie: gm.cookie }, payload: { name: "x" } });
    expect(r.statusCode).toBe(403);
  });
});

describe("ruolo GM per campagna", () => {
  it("un GM di campagna che non è admin globale gestisce la campagna; un admin non GM non ci entra", async () => {
    ctx = await createTestApp();
    const admin = await loginAs(ctx.app, "admin");
    const other = await loginAs(ctx.app, "player");
    const gmPlayer = await loginAs(ctx.app, "player");
    const campaignId = await createCampaignAs(ctx, admin.cookie);
    await addMemberAs(ctx, admin.cookie, campaignId, gmPlayer.user.id);
    await setRoleAs(ctx, admin.cookie, campaignId, gmPlayer.user.id, "admin");
    await addMemberAs(ctx, admin.cookie, campaignId, other.user.id);

    // Il nuovo GM (account giocatore) apre il registro e la lista schede: sono riservati al GM della campagna.
    const log = await ctx.app.inject({ method: "GET", url: `/campaigns/${campaignId}/game-log`, headers: { cookie: gmPlayer.cookie } });
    expect(log.statusCode).toBe(200);
    const sheets = await ctx.app.inject({ method: "GET", url: `/campaigns/${campaignId}/sheets`, headers: { cookie: gmPlayer.cookie } });
    expect(sheets.statusCode).toBe(200);

    // Ma non può nominare altri GM: lo fa solo l'admin globale.
    const promote = await ctx.app.inject({
      method: "PATCH",
      url: `/campaigns/${campaignId}/members/${other.user.id}`,
      headers: { origin: ORIGIN, cookie: gmPlayer.cookie },
      payload: { role: "admin" },
    });
    expect(promote.statusCode).toBe(403);

    // Il giocatore semplice non apre il registro.
    const denied = await ctx.app.inject({ method: "GET", url: `/campaigns/${campaignId}/game-log`, headers: { cookie: other.cookie } });
    expect(denied.statusCode).toBe(403);
  });

  it("l'admin globale che non è GM della campagna non ne apre il registro (403) né le schede (404)", async () => {
    ctx = await createTestApp();
    const admin = await loginAs(ctx.app, "admin");
    const gm = await loginAs(ctx.app, "admin");
    const campaignId = await createCampaignAs(ctx, gm.cookie);
    const log = await ctx.app.inject({ method: "GET", url: `/campaigns/${campaignId}/game-log`, headers: { cookie: admin.cookie } });
    expect(log.statusCode).toBe(403);
    const sheets = await ctx.app.inject({ method: "GET", url: `/campaigns/${campaignId}/sheets`, headers: { cookie: admin.cookie } });
    expect(sheets.statusCode).toBe(404);
  });

  it("non si declassa l'ultimo GM (409); con un altro GM sì; ruolo inesistente o utente fuori campagna: 404", async () => {
    ctx = await createTestApp();
    const admin = await loginAs(ctx.app, "admin");
    const second = await loginAs(ctx.app, "player");
    const campaignId = await createCampaignAs(ctx, admin.cookie);
    await addMemberAs(ctx, admin.cookie, campaignId, second.user.id);
    const url = `/campaigns/${campaignId}/members/${admin.user.id}`;
    const headers = { origin: ORIGIN, cookie: admin.cookie };
    expect((await ctx.app.inject({ method: "PATCH", url, headers, payload: { role: "player" } })).statusCode).toBe(409);
    await setRoleAs(ctx, admin.cookie, campaignId, second.user.id, "admin");
    expect((await ctx.app.inject({ method: "PATCH", url, headers, payload: { role: "player" } })).statusCode).toBe(200);
    const ghost = await ctx.app.inject({ method: "PATCH", url: `/campaigns/${campaignId}/members/nessuno`, headers, payload: { role: "admin" } });
    expect(ghost.statusCode).toBe(404);
    const invalid = await ctx.app.inject({ method: "PATCH", url, headers, payload: { role: "owner" } });
    expect(invalid.statusCode).toBe(400);
  });

  it("GET /campaigns/mine riporta il ruolo nella campagna", async () => {
    ctx = await createTestApp();
    const admin = await loginAs(ctx.app, "admin");
    const player = await loginAs(ctx.app, "player");
    const id = await createCampaignAs(ctx, admin.cookie, "Alfa");
    await addMemberAs(ctx, admin.cookie, id, player.user.id);
    const mine = await ctx.app.inject({ method: "GET", url: "/campaigns/mine", headers: { cookie: player.cookie } });
    expect(mine.json().campaigns).toEqual([expect.objectContaining({ id, role: "player" })]);
    const gmMine = await ctx.app.inject({ method: "GET", url: "/campaigns/mine", headers: { cookie: admin.cookie } });
    expect(gmMine.json().campaigns).toEqual([expect.objectContaining({ id, role: "admin" })]);
  });
});
