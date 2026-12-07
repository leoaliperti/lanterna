import { PDFDocument } from "pdf-lib";
import type { FastifyRequest } from "fastify";

/** Un modulo non oltre 20 pagine (il tipo `pages` del template lo dice comunque). */
export const MAX_FORM_PAGES = 20;
export const PDF_MAGIC = Buffer.from("%PDF-");

/** Un campo del PDF con moduli (AcroForm): posizione normalizzata (0-1), origine in alto a sinistra. */
export interface PdfWidget {
  name: string;
  page: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface InspectedPdf {
  pages: number;
  widgets: PdfWidget[];
}

export class PdfUnreadableError extends Error {}

/** Controlla i byte (`%PDF-`) e poi lo legge con pdf-lib: un PDF cifrato o rotto viene rifiutato. */
export async function inspectPdf(buffer: Buffer): Promise<InspectedPdf> {
  if (buffer.length < PDF_MAGIC.length || !buffer.subarray(0, PDF_MAGIC.length).equals(PDF_MAGIC)) {
    throw new PdfUnreadableError("Non è un PDF");
  }
  let doc: PDFDocument;
  try {
    doc = await PDFDocument.load(buffer, { updateMetadata: false });
  } catch {
    throw new PdfUnreadableError("PDF non leggibile (forse protetto da password)");
  }
  const pages = doc.getPages();
  const pageRefs = pages.map((p) => p.ref.toString());
  const widgets: PdfWidget[] = [];
  for (const field of acroFields(doc)) {
    const name = field.getName();
    for (const widget of field.acroField.getWidgets()) {
      const pageIndex = pageRefs.indexOf(widget.P()?.toString() ?? "");
      if (pageIndex < 0) continue;
      const box = pages[pageIndex]!.getMediaBox();
      const r = widget.getRectangle();
      const norm = normalize(
        { x: (r.x - box.x) / box.width, y: (box.y + box.height - (r.y + r.height)) / box.height, w: r.width / box.width, h: r.height / box.height },
      );
      if (norm) widgets.push({ name, page: pageIndex, ...norm });
    }
  }
  return { pages: pages.length, widgets };
}

/** I campi del modulo; un PDF senza AcroForm non ne ha. */
function acroFields(doc: PDFDocument) {
  try {
    return doc.getForm().getFields();
  } catch {
    return [];
  }
}

/** Rettangolo dentro la pagina, con lati positivi; `null` se non sta sulla pagina. */
function normalize(r: { x: number; y: number; w: number; h: number }) {
  const x = Math.min(Math.max(r.x, 0), 1);
  const y = Math.min(Math.max(r.y, 0), 1);
  const w = Math.min(r.w, 1 - x);
  const h = Math.min(r.h, 1 - y);
  if (!(w > 0 && h > 0) || !Number.isFinite(x + y + w + h)) return null;
  return { x, y, w, h };
}

export type UploadResult = { ok: true; buffer: Buffer; filename: string | undefined } | { ok: false; status: number; error: string };

/** Legge l'unico file multipart della richiesta, con i codici di errore dell'upload del modulo. */
export async function readPdfUpload(request: FastifyRequest): Promise<UploadResult> {
  try {
    const file = await request.file();
    if (!file) return { ok: false, status: 400, error: "Nessun file" };
    return { ok: true, buffer: await file.toBuffer(), filename: file.filename };
  } catch (err) {
    const code = (err as { code?: string }).code;
    if (code === "FST_REQ_FILE_TOO_LARGE") return { ok: false, status: 413, error: "File troppo grande" };
    if (code === "FST_INVALID_MULTIPART_CONTENT_TYPE") return { ok: false, status: 415, error: "Serve multipart/form-data" };
    if (code === "FST_FILES_LIMIT" || code === "FST_PARTS_LIMIT" || code === "FST_FIELDS_LIMIT") {
      return { ok: false, status: 400, error: "Un solo file per richiesta" };
    }
    throw err;
  }
}
