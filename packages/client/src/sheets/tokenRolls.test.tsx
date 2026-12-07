import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { blankDoc, type SheetDoc, type SheetSummary, type TokenView } from "@lanterna/shared";
import { ToastProvider } from "../ui";

/* Dati FITTIZI. Si verifica solo cosa mostra il pannello e quale formula parte; l'esito è del server. */

const rollTarget = vi.fn(async () => {});
const rollFormula = vi.fn(async () => true);
let ctx: { campaignId: string; user: { id: string }; isGm: boolean; sheets: SheetSummary[] };
let doc: SheetDoc;

vi.mock("./SheetsProvider", () => ({ useSheets: () => ctx }));
vi.mock("./useSheetRoll", () => ({ useSheetRoll: () => ({ rollTarget, rollFormula }) }));
vi.mock("./sheetsApi", () => ({ getSheet: vi.fn(async () => ({ doc })), sheetErrorMessage: () => "errore" }));

import { TokenRollsSheet } from "./TokenRollsSheet";

function summary(id: string, over: Partial<SheetSummary>): SheetSummary {
  return { id, campaignId: "c1", kind: "pc", name: "Eroe", ownerUserId: "luca", version: 1, updatedAt: "x", ...over } as SheetSummary;
}
const token = (id: string, owner: string | null): TokenView => ({ id, name: "Eroe", ownerUserId: owner }) as TokenView;

function setup(isGm: boolean, sheets: SheetSummary[]) {
  const d = blankDoc("Eroe");
  doc = { ...d, extras: { ...d.extras, attacks: [{ id: "a1", name: "Spada di prova", ability: "str", proficient: true, bonus: 1, damage: "1d8+3", damageType: "slashing", magical: false }] } };
  ctx = { campaignId: "c1", user: { id: isGm ? "gm" : "luca" }, isGm, sheets };
}

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe("TokenRollsSheet", () => {
  it("il giocatore tira attacco e danno dalla propria scheda", async () => {
    setup(false, [summary("s1", {})]);
    render(<ToastProvider><TokenRollsSheet token={token("t1", "luca")} onClose={() => {}} /></ToastProvider>);
    await userEvent.click(await screen.findByRole("button", { name: /Attacco con Spada di prova/ }));
    expect(rollTarget).toHaveBeenCalledWith(expect.objectContaining({ kind: "attack", ability: "str", bonus: 1 }), "Attacco: Spada di prova");
    await userEvent.click(screen.getByRole("button", { name: /Danno di Spada di prova/ }));
    expect(rollFormula).toHaveBeenCalledWith("1d8+3", "Danno: Spada di prova");
  });

  it("il giocatore non vede i tiri di un token altrui", async () => {
    setup(false, [summary("s1", {})]);
    render(<ToastProvider><TokenRollsSheet token={token("t2", "marco")} onClose={() => {}} /></ToastProvider>);
    expect(await screen.findByText(/Nessuna scheda collegata/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: /Attacco con/ })).toBeNull();
  });

  it("il GM usa la scheda collegata al token", async () => {
    setup(true, [summary("s1", { tokenId: "t9", ownerUserId: null, kind: "monster" })]);
    render(<ToastProvider><TokenRollsSheet token={token("t9", null)} onClose={() => {}} /></ToastProvider>);
    await waitFor(() => expect(screen.getByRole("button", { name: /Attacco con Spada di prova/ })).toBeTruthy());
  });
});
