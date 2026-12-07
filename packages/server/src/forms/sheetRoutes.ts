import { createReadStream } from "node:fs";
import { mkdir, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import {
  FormTemplateResponseSchema,
  FormTemplateSchema,
  SaveFormTemplateSchema,
  sourceForPdfField,
  type FormField,
  type FormTemplateResponse,
} from "@lanterna/shared";
import { requireSession } from "../auth/session.js";
import { requireCampaignGm } from "../campaigns/guards.js";
import { isCampaignGm } from "../campaigns/store.js";
import type { AppConfig } from "../config.js";
import { sheetFormTemplate } from "../db/schema.js";
import { canView, getRow, isMember, type Viewer } from "../sheets/store.js";
import { MAX_FORM_PAGES, PdfUnreadableError, inspectPdf, readPdfUpload } from "./pdf.js";

/** Cartella dei PDF (quella del modulo della campagna): i PDF delle schede vi stanno come `sheet-<sheetId>.pdf`. */
export function sheetFormDir(uploadDir: string): string {
  return join(resolve(uploadDir), "forms");
}

/** Percorso del PDF di una scheda. L'id è un UUID già validato dalla rotta, mai un dato libero. */
export function sheetPdfPath(uploadDir: string, sheetId: string): string {
  return join(sheetFormDir(uploadDir), `sheet-${sheetId}.pdf`);
}

/** Rimuove il PDF di una scheda eliminata (la riga in database cade da sola per la cascata). */
export async function dropSheetPdf(uploadDir: string, sheetId: string): Promise<void> {
  await rm(sheetPdfPath(uploadDir, sheetId), { force: true });
}

const id = { type: "string", minLength: 1, maxLength: 64, pattern: "^[A-Za-z0-9_-]+$" } as const;
const params = { type: "object", required: ["id", "sheetId"], properties: { id, sheetId: id } } as const;
const writeLimit = { rateLimit: { max: 20, timeWindow: 60_000 } };
const saveLimit = { rateLimit: { max: 120, timeWindow: 60_000 } };

/** Quanti nomi di campi non riconosciuti mostrare al GM (il resto si conta soltanto). */
const MAX_UNMAPPED_NAMES = 30;

function fail(reply: FastifyReply, status: number, error: string) {
  return reply.code(status).send({ error });
}

/**
 * PDF di una singola scheda di personaggio, sotto `/campaigns/:id/sheets/:sheetId/form`.
 *
 * - Lo carica, lo calibra ed elimina solo il GM DELLA CAMPAGNA (ruolo per campagna, `requireCampaignGm`): il ruolo
 *   globale admin non basta. Solo le schede `pc` hanno un PDF.
 * - Lo legge chi può vedere la scheda: il GM, o il giocatore proprietario. Gli altri ricevono 404,
 *   come per la scheda stessa. Il giocatore compila con `PUT /sheets/:sheetId` (la scheda è la fonte
 *   di verità), non con questa rotta.
 * - I campi di un PDF con moduli (AcroForm) il cui nome è una sorgente del registro diventano campi del
 *   modulo; gli altri restano da calibrare a mano.
 */
export async function sheetFormRoutes(app: FastifyInstance, config: AppConfig) {
  const db = app.database.db;
  const dir = sheetFormDir(config.uploadDir);
  await mkdir(dir, { recursive: true });
  const onlyGm = requireCampaignGm(db);

  /** Chi chiede, nella campagna (GM o membro); altrimenti `null` (404 per l'utente). */
  async function enter(request: FastifyRequest, campaignId: string): Promise<Viewer | null> {
    const user = request.session!.user;
    const isGm = await isCampaignGm(db, campaignId, user.id);
    const ok = isGm || (await isMember(db, campaignId, user.id));
    return ok ? { userId: user.id, isGm } : null;
  }

  /** La scheda, se esiste e il chiamante la può vedere; altrimenti `null` (sempre 404 per l'utente). */
  async function visibleSheet(request: FastifyRequest, campaignId: string, sheetId: string) {
    const viewer = await enter(request, campaignId);
    if (!viewer) return null;
    const row = await getRow(db, campaignId, sheetId);
    if (!row || !canView(row, viewer)) return null;
    return row;
  }

  /** Scrittura: solo il GM, e solo su una scheda `pc` che esiste. */
  async function writableSheet(reply: FastifyReply, campaignId: string, sheetId: string) {
    const row = await getRow(db, campaignId, sheetId);
    if (!row) return { error: fail(reply, 404, "Scheda inesistente") } as const;
    if (row.kind !== "pc") return { error: fail(reply, 400, "Solo le schede dei personaggi hanno un PDF") } as const;
    return { row } as const;
  }

  async function formRow(sheetId: string) {
    return db.query.sheetFormTemplate.findFirst({ where: eq(sheetFormTemplate.sheetId, sheetId) });
  }

  function templateOf(row: typeof sheetFormTemplate.$inferSelect | undefined): FormTemplateResponse {
    if (!row) return FormTemplateResponseSchema.parse({ template: null, hasPdf: false });
    const parsed = FormTemplateSchema.safeParse({ version: 1, name: row.name, pages: row.pages, fields: JSON.parse(row.fields) });
    if (!parsed.success) throw new Error("Modulo della scheda non valido in database");
    return FormTemplateResponseSchema.parse({
      template: { name: parsed.data.name, pages: parsed.data.pages, fields: parsed.data.fields },
      hasPdf: true,
    });
  }

  const sheetPath = "/campaigns/:id/sheets/:sheetId/form";

  app.get<{ Params: { id: string; sheetId: string } }>(
    sheetPath,
    { onRequest: requireSession, schema: { params: params } },
    async (request, reply): Promise<FormTemplateResponse | void> => {
      const row = await visibleSheet(request, request.params.id, request.params.sheetId);
      if (!row) return fail(reply, 404, "Scheda inesistente");
      reply.header("Cache-Control", "no-store");
      return templateOf(await formRow(row.id));
    },
  );

  app.get<{ Params: { id: string; sheetId: string } }>(
    `${sheetPath}/pdf`,
    { onRequest: requireSession, schema: { params: params } },
    async (request, reply) => {
      const row = await visibleSheet(request, request.params.id, request.params.sheetId);
      if (!row || !(await formRow(row.id))) return fail(reply, 404, "Non trovato");
      const path = resolve(sheetPdfPath(config.uploadDir, row.id));
      if (!path.startsWith(dir + sep)) return fail(reply, 404, "Non trovato");
      const stream = createReadStream(path);
      try {
        await new Promise<void>((ok, ko) => {
          stream.once("open", () => ok());
          stream.once("error", ko);
        });
      } catch {
        return fail(reply, 404, "Non trovato");
      }
      return reply
        .header("Content-Type", "application/pdf")
        .header("Cache-Control", "private, no-cache")
        .header("X-Content-Type-Options", "nosniff")
        .send(stream);
    },
  );

  app.post<{ Params: { id: string; sheetId: string } }>(
    `${sheetPath}/pdf`,
    { onRequest: onlyGm, schema: { params: params }, config: writeLimit },
    async (request, reply) => {
      const { id: campaignId, sheetId } = request.params;
      const target = await writableSheet(reply, campaignId, sheetId);
      if ("error" in target) return target.error;
      const upload = await readPdfUpload(request);
      if (!upload.ok) return fail(reply, upload.status, upload.error);
      let pdf;
      try {
        pdf = await inspectPdf(upload.buffer);
      } catch (err) {
        if (err instanceof PdfUnreadableError) return fail(reply, 415, err.message);
        throw err;
      }
      if (pdf.pages < 1 || pdf.pages > MAX_FORM_PAGES) return fail(reply, 413, `Il PDF deve avere da 1 a ${MAX_FORM_PAGES} pagine`);

      // Campi del PDF con moduli: quelli il cui nome è una sorgente diventano campi; gli altri si contano.
      const fields: FormField[] = [];
      const unmapped = new Set<string>();
      for (const w of pdf.widgets) {
        const source = sourceForPdfField(w.name);
        if (!source) {
          unmapped.add(w.name);
          continue;
        }
        fields.push({ id: `pdf-${fields.length + 1}`, page: w.page, x: w.x, y: w.y, w: w.w, h: w.h, source });
      }
      const checked = FormTemplateSchema.safeParse({ version: 1, name: target.row.name, pages: pdf.pages, fields });
      if (!checked.success) return fail(reply, 400, checked.error.issues[0]?.message ?? "Campi del PDF non validi");

      const pdfFile = sheetPdfPath(config.uploadDir, sheetId);
      const tmp = join(dir, `.${randomUUID()}.tmp`);
      await writeFile(tmp, upload.buffer, { flag: "wx", mode: 0o600 });
      await rename(tmp, pdfFile);

      const name = (upload.filename ?? "").replace(/\.pdf$/i, "").trim().slice(0, 120) || target.row.name;
      const now = new Date();
      const values = { campaignId, name, pages: pdf.pages, fields: JSON.stringify(checked.data.fields), pdfBytes: upload.buffer.length, updatedAt: now };
      await db
        .insert(sheetFormTemplate)
        .values({ sheetId, ...values, createdAt: now })
        .onConflictDoUpdate({ target: sheetFormTemplate.sheetId, set: values });

      return reply.code(201).send({
        ...FormTemplateResponseSchema.parse({ template: { name, pages: pdf.pages, fields: checked.data.fields }, hasPdf: true }),
        pdfFields: {
          widgets: pdf.widgets.length,
          imported: fields.length,
          unmapped: [...unmapped].slice(0, MAX_UNMAPPED_NAMES),
          unmappedCount: unmapped.size,
        },
      });
    },
  );

  app.put<{ Params: { id: string; sheetId: string } }>(
    sheetPath,
    { onRequest: onlyGm, schema: { params: params }, config: saveLimit },
    async (request, reply) => {
      const { id: campaignId, sheetId } = request.params;
      const target = await writableSheet(reply, campaignId, sheetId);
      if ("error" in target) return target.error;
      const row = await formRow(sheetId);
      if (!row) return fail(reply, 409, "Carica prima il PDF di questa scheda");
      const parsed = SaveFormTemplateSchema.safeParse(request.body);
      if (!parsed.success) return fail(reply, 400, parsed.error.issues[0]?.message ?? "Dati non validi");
      const checked = FormTemplateSchema.safeParse({ version: 1, name: parsed.data.name, pages: row.pages, fields: parsed.data.fields });
      if (!checked.success) return fail(reply, 400, checked.error.issues[0]?.message ?? "Modulo non valido");
      await db
        .update(sheetFormTemplate)
        .set({ name: checked.data.name, fields: JSON.stringify(checked.data.fields), updatedAt: new Date() })
        .where(eq(sheetFormTemplate.sheetId, sheetId));
      return reply.send(FormTemplateResponseSchema.parse({ template: { name: checked.data.name, pages: row.pages, fields: checked.data.fields }, hasPdf: true }));
    },
  );

  app.delete<{ Params: { id: string; sheetId: string } }>(
    sheetPath,
    { onRequest: onlyGm, schema: { params: params } },
    async (request, reply) => {
      const { id: campaignId, sheetId } = request.params;
      const target = await writableSheet(reply, campaignId, sheetId);
      if ("error" in target) return target.error;
      if (!(await formRow(sheetId))) return fail(reply, 404, "Non trovato");
      await db.delete(sheetFormTemplate).where(eq(sheetFormTemplate.sheetId, sheetId));
      await rm(sheetPdfPath(config.uploadDir, sheetId), { force: true });
      return reply.code(204).send();
    },
  );
}
