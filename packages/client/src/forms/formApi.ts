import type { FormTemplateResponse, SaveFormTemplateRequest } from "@lanterna/shared";
import { ApiRequestError, request } from "../api/client";
import { API_BASE } from "../realtime/urls";

/**
 * Modulo sopra il PDF (REST). Permessi e validazione stanno sul server.
 * Senza `sheetId` è il PDF del GM della campagna; con `sheetId` è il PDF di quella scheda di personaggio.
 */

const base = (campaignId: string, sheetId?: string | null) =>
  sheetId
    ? `/campaigns/${encodeURIComponent(campaignId)}/sheets/${encodeURIComponent(sheetId)}/form`
    : `/campaigns/${encodeURIComponent(campaignId)}/form`;

export function getForm(campaignId: string, sheetId?: string | null): Promise<FormTemplateResponse> {
  return request("GET", base(campaignId, sheetId));
}

export function saveForm(campaignId: string, body: SaveFormTemplateRequest, sheetId?: string | null): Promise<FormTemplateResponse> {
  return request("PUT", base(campaignId, sheetId), { body });
}

export async function deleteForm(campaignId: string, sheetId?: string | null): Promise<void> {
  await request("DELETE", base(campaignId, sheetId));
}

/** URL del PDF per il visualizzatore (il cookie di sessione è inviato con `withCredentials`). */
export function formPdfUrl(campaignId: string, sheetId?: string | null): string {
  return `${API_BASE}${base(campaignId, sheetId)}/pdf`;
}

export interface UploadedForm extends FormTemplateResponse {
  droppedFields?: number;
  /** Solo per il PDF di una scheda: campi del PDF con moduli letti e quanti sono stati riconosciuti. */
  pdfFields?: { widgets: number; imported: number; unmapped: string[]; unmappedCount: number };
}

/** Carica il PDF (del GM o di una scheda). Il server ne verifica i byte e il numero di pagine. */
export async function uploadFormPdf(campaignId: string, file: File, sheetId?: string | null): Promise<UploadedForm> {
  const form = new FormData();
  form.append("file", file);
  let response: Response;
  try {
    response = await fetch(`${API_BASE}${base(campaignId, sheetId)}/pdf`, {
      method: "POST",
      credentials: "include",
      body: form,
    });
  } catch {
    throw new ApiRequestError(0, "Impossibile raggiungere il server. Controlla la connessione e riprova.");
  }
  const data = (await response.json().catch(() => null)) as (Partial<UploadedForm> & { error?: string }) | null;
  if (!response.ok || !data || !data.template) {
    throw new ApiRequestError(response.status, data?.error ?? "Caricamento del PDF non riuscito.");
  }
  return data as UploadedForm;
}
