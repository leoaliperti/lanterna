import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { blankDoc, snapshotOf, type RollEntry, type SavePrompt, type SheetRecord } from "@lanterna/shared";
import { ApiRequestError } from "../api/client";

/* Dati FITTIZI. Realtime, chat e REST sono simulati: si verifica che dopo il tiro l'esito venga scritto sulla scheda. */

const events: { handler: ((e: unknown) => void) | null } = { handler: null };
const rollListeners: Array<(e: RollEntry) => void> = [];
const getSheet = vi.fn();
const saveSheet = vi.fn();

vi.mock("../realtime/RealtimeProvider", () => ({
  useRealtimeClient: () => ({ onEvent: (h: (e: unknown) => void) => ((events.handler = h), () => (events.handler = null)) })
}));
vi.mock("../chat", () => ({ useChatStore: () => ({ onRoll: (l: (e: RollEntry) => void) => (rollListeners.push(l), () => rollListeners.splice(rollListeners.indexOf(l), 1)) }) }));
vi.mock("../chat/DiceBar", () => ({ useRoll: () => async () => null }));
vi.mock("../sheets/sheetsApi", async (orig) => ({ ...(await orig<typeof import("../sheets/sheetsApi")>()), getSheet: (...a: unknown[]) => getSheet(...a), saveSheet: (...a: unknown[]) => saveSheet(...a) }));

import { SavePrompts } from "./SavePrompts";

const prompt: SavePrompt = { type: "save.prompt", id: "pr1", sceneId: "s1", tokenId: "t1", sheetId: "sh1", spell: "Palla di prova", ability: "dex", dc: 14 };

function record(version: number, saveLog: SheetRecord["doc"]["extras"]["saveLog"] = []): SheetRecord {
  const d = blankDoc("Eroe di prova");
  const doc = { ...d, extras: { ...d.extras, saveLog } };
  return { id: "sh1", campaignId: "c1", kind: "pc", name: "Eroe di prova", ownerUserId: "luca", tokenId: null, version, updatedAt: "2026-01-01T00:00:00.000Z", doc, ...snapshotOf(doc) };
}

async function rollIt() {
  render(<SavePrompts campaignId="c1" userId="luca" />);
  act(() => events.handler?.({ type: "message", message: prompt }));
  await userEvent.click(await screen.findByRole("button", { name: "Tira il salvezza" }));
  await waitFor(() => expect(rollListeners.length).toBe(1));
  act(() => rollListeners[0]!({ authorId: "luca", label: "Salvezza Destrezza vs Palla di prova", total: 11 } as RollEntry));
}

beforeEach(() => {
  getSheet.mockReset();
  saveSheet.mockReset();
  rollListeners.length = 0;
});
afterEach(cleanup);

describe("SavePrompts: esito sulla scheda", () => {
  it("dopo il tiro scrive l'esito sulla scheda con la versione letta", async () => {
    getSheet.mockResolvedValue(record(3));
    saveSheet.mockResolvedValue(record(4));
    await rollIt();
    expect(await screen.findByText(/Totale 11 contro CD 14: fallito/)).toBeTruthy();
    await waitFor(() => expect(saveSheet).toHaveBeenCalledTimes(1));
    const [campaignId, sheetId, body] = saveSheet.mock.calls[0]!;
    expect([campaignId, sheetId, body.version]).toEqual(["c1", "sh1", 3]);
    expect(body.doc.extras.saveLog).toEqual([expect.objectContaining({ id: "pr1", spell: "Palla di prova", ability: "dex", dc: 14, total: 11, success: false })]);
    expect(body.doc.sheet.conditions).toEqual([]);
  });

  it("su 409 rilegge la scheda e riprova; se la scrittura fallisce lo dice", async () => {
    getSheet.mockResolvedValueOnce(record(3)).mockResolvedValueOnce(record(3)).mockResolvedValueOnce(record(5));
    saveSheet.mockRejectedValueOnce(new ApiRequestError(409, "x", "CONFLICT")).mockResolvedValueOnce(record(6));
    await rollIt();
    await waitFor(() => expect(saveSheet).toHaveBeenCalledTimes(2));
    expect(saveSheet.mock.calls[1]![2].version).toBe(5);
  });

  it("errore di scrittura: avviso, ma l'esito del pop-up resta", async () => {
    getSheet.mockResolvedValue(record(1));
    saveSheet.mockRejectedValue(new ApiRequestError(403, "no"));
    await rollIt();
    expect(await screen.findByRole("alert")).toBeTruthy();
    expect(screen.getByText(/Totale 11 contro CD 14/)).toBeTruthy();
  });
});
