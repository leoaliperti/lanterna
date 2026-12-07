import { MAX_SAVE_LOG, type SaveLogEntry } from "@lanterna/shared";
import { getSheet, isConflict, saveSheet } from "./sheetsApi";

/**
 * Scrive sulla scheda l'esito di un tiro salvezza da area: rilegge la scheda, aggiunge la voce in coda
 * (tetto `MAX_SAVE_LOG`, i più vecchi si scartano) e salva con la versione letta. Su 409 rilegge e riprova.
 * Un esito già presente (stesso id) non si scrive due volte. Le condizioni non si toccano: sono del GM.
 */
export async function recordSaveOutcome(campaignId: string, sheetId: string, entry: SaveLogEntry, attempts = 3): Promise<void> {
  for (let i = 0; i < attempts; i++) {
    const rec = await getSheet(campaignId, sheetId);
    if (rec.doc.extras.saveLog.some((e) => e.id === entry.id)) return;
    const saveLog = [...rec.doc.extras.saveLog, entry].slice(-MAX_SAVE_LOG);
    try {
      await saveSheet(campaignId, sheetId, { version: rec.version, doc: { ...rec.doc, extras: { ...rec.doc.extras, saveLog } } });
      return;
    } catch (err) {
      if (!isConflict(err) || i === attempts - 1) throw err;
    }
  }
}
