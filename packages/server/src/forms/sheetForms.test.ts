import { existsSync } from "node:fs";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { PDFDocument } from "pdf-lib";
import { blankDoc, type SheetRecord } from "@lanterna/shared";
import { addMemberAs, createCampaignAs, createTable, setRoleAs, type Table } from "../test/campaign.js";
import { ORIGIN, createTestApp, loginAs, type TestContext } from "../test/helpers.js";
import { multipart } from "../test/images.js";
import { sheetPdfPath } from "./sheetRoutes.js";

let ctx: TestContext;
let t: Table;
beforeEach(async () => {
  ctx = await createTestApp();
  t = await createTable(ctx);
});
afterEach(async () => {
  await ctx.close();
});

/** PDF di una pagina: con campi di modulo (AcroForm) se `fieldNames` è dato, altrimenti senza. */
async function pdf(fieldNames: string[] = []): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const page = doc.addPage([594, 783]);
  const form = doc.getForm();
  fieldNames.forEach((name, i) => {
    form.createTextField(name).addToPage(page, { x: 50, y: 700 - i * 60, width: 100, height: 20 });
  });
  return Buffer.from(await doc.save());
}

async function sheet(cookie: string, kind: "pc" | "monster", ownerUserId: string | null = null): Promise<SheetRecord> {
  const res = await ctx.app.inject({
    method: "POST",
    url: `/campaigns/${t.campaignId}/sheets`,
    headers: { origin: ORIGIN, cookie },
    payload: { kind, doc: blankDoc("Aria", kind), ownerUserId },
  });
  expect(res.statusCode, res.body).toBe(201);
  return res.json<SheetRecord>();
}

function call(cookie: string | undefined, method: "GET" | "PUT" | "DELETE", sheetId: string, path = "", payload?: unknown) {
  return ctx.app.inject({
    method,
    url: `/campaigns/${t.campaignId}/sheets/${sheetId}/form${path}`,
    headers: { origin: ORIGIN, ...(cookie ? { cookie } : {}) },
    ...(payload !== undefined ? { payload: payload as object } : {}),
  });
}

function upload(cookie: string, sheetId: string, file: Buffer, filename = "scheda di Aria.pdf", contentType = "application/pdf") {
  const body = multipart(file, filename, contentType);
  return ctx.app.inject({
    method: "POST",
    url: `/campaigns/${t.campaignId}/sheets/${sheetId}/form/pdf`,
    headers: { origin: ORIGIN, cookie, ...body.headers },
    payload: body.payload,
  });
}

describe("PDF di una scheda: permessi", () => {
  it("anonimo: 401 su ogni rotta", async () => {
    const s = await sheet(t.gm.cookie, "pc", t.p1.id);
    expect((await call(undefined, "GET", s.id)).statusCode).toBe(401);
    expect((await call(undefined, "PUT", s.id, "", { name: "x", fields: [] })).statusCode).toBe(401);
    expect((await call(undefined, "DELETE", s.id)).statusCode).toBe(401);
    expect((await ctx.app.inject({ method: "GET", url: `/campaigns/${t.campaignId}/sheets/${s.id}/form/pdf` })).statusCode).toBe(401);
  });

  it("solo il GM carica, calibra ed elimina il PDF della scheda", async () => {
    const s = await sheet(t.gm.cookie, "pc", t.p1.id);
    expect((await upload(t.p1.cookie, s.id, await pdf())).statusCode).toBe(403);
    expect((await call(t.p1.cookie, "PUT", s.id, "", { name: "x", fields: [] })).statusCode).toBe(403);
    expect((await call(t.p1.cookie, "DELETE", s.id)).statusCode).toBe(403);
    expect((await upload(t.gm.cookie, s.id, await pdf())).statusCode).toBe(201);
    expect((await call(t.p1.cookie, "DELETE", s.id)).statusCode).toBe(403);
  });

  it("admin globale che non è GM della campagna: 403 su carica/calibra/elimina, 404 in lettura", async () => {
    const s = await sheet(t.gm.cookie, "pc", t.p1.id);
    const admin = await loginAs(ctx.app, "admin");
    expect((await upload(admin.cookie, s.id, await pdf())).statusCode).toBe(403);
    expect((await call(admin.cookie, "PUT", s.id, "", { name: "x", fields: [] })).statusCode).toBe(403);
    expect((await call(admin.cookie, "DELETE", s.id)).statusCode).toBe(403);
    expect((await call(admin.cookie, "GET", s.id)).statusCode).toBe(404);
  });

  it("un GM della campagna che non è admin globale carica, calibra ed elimina il PDF", async () => {
    await setRoleAs(ctx, t.gm.cookie, t.campaignId, t.p1.id, "admin");
    const s = await sheet(t.gm.cookie, "pc", t.p2.id);
    expect((await upload(t.p1.cookie, s.id, await pdf(["str.score"]))).statusCode).toBe(201);
    const save = await call(t.p1.cookie, "PUT", s.id, "", { name: "Aria", fields: [] });
    expect(save.statusCode).toBe(200);
    expect((await call(t.p1.cookie, "DELETE", s.id)).statusCode).toBe(204);
  });

  it("il GM di un'altra campagna non gestisce il PDF di questa: 403", async () => {
    const other = await createCampaignAs(ctx, t.gm.cookie, "Altra campagna");
    await addMemberAs(ctx, t.gm.cookie, other, t.p2.id);
    await setRoleAs(ctx, t.gm.cookie, other, t.p2.id, "admin");
    const s = await sheet(t.gm.cookie, "pc", t.p1.id);
    expect((await upload(t.p2.cookie, s.id, await pdf())).statusCode).toBe(403);
    expect((await call(t.p2.cookie, "DELETE", s.id)).statusCode).toBe(403);
  });

  it("il giocatore proprietario legge il modulo e il PDF; gli altri ricevono 404", async () => {
    const s = await sheet(t.gm.cookie, "pc", t.p1.id);
    await upload(t.gm.cookie, s.id, await pdf());
    expect((await call(t.p1.cookie, "GET", s.id)).json().hasPdf).toBe(true);
    const owner = await ctx.app.inject({ method: "GET", url: `/campaigns/${t.campaignId}/sheets/${s.id}/form/pdf`, headers: { cookie: t.p1.cookie } });
    expect(owner.statusCode).toBe(200);
    expect(owner.headers["content-type"]).toBe("application/pdf");
    expect(owner.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");
    expect((await call(t.p2.cookie, "GET", s.id)).statusCode).toBe(404);
    expect((await ctx.app.inject({ method: "GET", url: `/campaigns/${t.campaignId}/sheets/${s.id}/form/pdf`, headers: { cookie: t.p2.cookie } })).statusCode).toBe(404);
  });

  it("uno statblock non ha PDF: il giocatore riceve 404 e il GM non può caricarne uno (400)", async () => {
    const monster = await sheet(t.gm.cookie, "monster");
    expect((await call(t.p1.cookie, "GET", monster.id)).statusCode).toBe(404);
    expect((await upload(t.gm.cookie, monster.id, await pdf())).statusCode).toBe(400);
  });

  it("un estraneo alla campagna non vede nemmeno la scheda", async () => {
    const s = await sheet(t.gm.cookie, "pc", t.p1.id);
    const outsider = await loginAs(ctx.app, "player");
    expect((await call(outsider.cookie, "GET", s.id)).statusCode).toBe(404);
  });
});

describe("caricamento e campi del PDF", () => {
  it("rifiuta un file che non è un PDF, anche se dichiarato tale", async () => {
    const s = await sheet(t.gm.cookie, "pc", t.p1.id);
    expect((await upload(t.gm.cookie, s.id, Buffer.from("non e' un pdf"))).statusCode).toBe(415);
  });

  it("i campi di modulo con un nome del registro diventano campi; gli altri si segnalano", async () => {
    const s = await sheet(t.gm.cookie, "pc", t.p1.id);
    const res = await upload(t.gm.cookie, s.id, await pdf(["str.score", "Nome del personaggio"]));
    expect(res.statusCode).toBe(201);
    const body = res.json();
    expect(body.template.pages).toBe(1);
    expect(body.template.fields).toHaveLength(1);
    const [field] = body.template.fields;
    expect(field.source).toBe("str.score");
    expect(field.page).toBe(0);
    // Dall'angolo in alto a sinistra: y = (783 - (700 + 20)) / 783. pdf-lib aggiunge 0,5 pt di bordo per lato.
    expect(field.x).toBeCloseTo(50 / 594, 2);
    expect(field.y).toBeCloseTo(63 / 783, 2);
    expect(field.w).toBeCloseTo(100 / 594, 2);
    expect(field.h).toBeCloseTo(20 / 783, 2);
    expect(body.pdfFields).toEqual({ widgets: 2, imported: 1, unmapped: ["Nome del personaggio"], unmappedCount: 1 });
  });

  it("un PDF senza campi di modulo si carica lo stesso: il GM calibra i campi a mano", async () => {
    const s = await sheet(t.gm.cookie, "pc", t.p1.id);
    const res = await upload(t.gm.cookie, s.id, await pdf());
    expect(res.statusCode).toBe(201);
    expect(res.json().template.fields).toEqual([]);
    expect(res.json().pdfFields.widgets).toBe(0);
  });

  it("il PDF di una scheda non tocca quello della campagna né le altre schede", async () => {
    const a = await sheet(t.gm.cookie, "pc", t.p1.id);
    const b = await sheet(t.gm.cookie, "pc", t.p2.id);
    await upload(t.gm.cookie, a.id, await pdf(["str.score"]));
    expect((await call(t.p2.cookie, "GET", b.id)).json()).toEqual({ template: null, hasPdf: false });
    expect((await call(t.gm.cookie, "GET", a.id)).json().hasPdf).toBe(true);
  });
});

describe("calibrazione e cancellazione", () => {
  it("il GM salva i campi; sorgenti sconosciute e campi fuori pagina sono rifiutati", async () => {
    const s = await sheet(t.gm.cookie, "pc", t.p1.id);
    await upload(t.gm.cookie, s.id, await pdf());
    const field = (id: string, source: string, page = 0) => ({ id, page, x: 0.1, y: 0.1, w: 0.2, h: 0.05, source });
    expect((await call(t.gm.cookie, "PUT", s.id, "", { name: "Aria", fields: [field("a", "name")] })).statusCode).toBe(200);
    expect((await call(t.gm.cookie, "PUT", s.id, "", { name: "Aria", fields: [field("a", "inventato")] })).statusCode).toBe(400);
    expect((await call(t.gm.cookie, "PUT", s.id, "", { name: "Aria", fields: [field("a", "name", 3)] })).statusCode).toBe(400);
    expect((await call(t.gm.cookie, "PUT", s.id, "", { name: "Aria", fields: [field("a", "constructor")] })).statusCode).toBe(400);
  });

  it("salvare i campi senza PDF caricato dà 409", async () => {
    const s = await sheet(t.gm.cookie, "pc", t.p1.id);
    expect((await call(t.gm.cookie, "PUT", s.id, "", { name: "x", fields: [] })).statusCode).toBe(409);
  });

  it("il GM elimina il PDF della scheda: spariscono riga e file", async () => {
    const s = await sheet(t.gm.cookie, "pc", t.p1.id);
    await upload(t.gm.cookie, s.id, await pdf(["str.score"]));
    const file = sheetPdfPath(ctx.config.uploadDir, s.id);
    expect(existsSync(file)).toBe(true);
    expect((await call(t.gm.cookie, "DELETE", s.id)).statusCode).toBe(204);
    expect(existsSync(file)).toBe(false);
    expect((await call(t.gm.cookie, "GET", s.id)).json()).toEqual({ template: null, hasPdf: false });
  });

  it("eliminando la scheda sparisce anche il suo PDF", async () => {
    const s = await sheet(t.gm.cookie, "pc", t.p1.id);
    await upload(t.gm.cookie, s.id, await pdf());
    const file = sheetPdfPath(ctx.config.uploadDir, s.id);
    expect(existsSync(file)).toBe(true);
    const del = await ctx.app.inject({ method: "DELETE", url: `/campaigns/${t.campaignId}/sheets/${s.id}`, headers: { origin: ORIGIN, cookie: t.gm.cookie } });
    expect(del.statusCode).toBe(204);
    expect(existsSync(file)).toBe(false);
  });
});
