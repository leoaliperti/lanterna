import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { blankDoc, type FormTemplate } from "@lanterna/shared";
import { SheetPdfTab, type SheetPdfTabProps } from "./SheetPdfTab";

// pdf.js non gira in jsdom: qui conta quale PDF il tab mostra e chi vede il pulsante di gestione.
const captured = vi.hoisted(() => ({ tab: null as null | { sheetId: string | null; template: FormTemplate } }));
vi.mock("../forms/FormTab", () => ({
  FormTab: (props: { sheetId: string | null; template: FormTemplate }) => {
    captured.tab = { sheetId: props.sheetId, template: props.template };
    return <div data-testid="form-tab" />;
  },
}));
vi.mock("../forms/FormManager", () => ({ FormManager: () => null }));

const own: FormTemplate = { version: 1, name: "Scheda di Aria", pages: 1, fields: [] };
const campaign: FormTemplate = { version: 1, name: "Scheda del GM", pages: 2, fields: [] };

function props(over: Partial<SheetPdfTabProps>): SheetPdfTabProps {
  return {
    campaignId: "c1",
    sheetId: "s1",
    isGm: false,
    canEdit: true,
    doc: blankDoc("Aria"),
    change: () => {},
    sheetTemplate: null,
    campaignTemplate: null,
    onChanged: () => {},
    ...over,
  };
}

afterEach(() => {
  cleanup();
  captured.tab = null;
});

describe("modulo di una scheda", () => {
  it("il PDF della scheda ha la precedenza su quello della campagna", () => {
    render(<SheetPdfTab {...props({ sheetTemplate: own, campaignTemplate: campaign })} />);
    expect(captured.tab).toEqual({ sheetId: "s1", template: own });
  });

  it("senza PDF della scheda si usa quello della campagna, senza sheetId", () => {
    render(<SheetPdfTab {...props({ campaignTemplate: campaign })} />);
    expect(captured.tab).toEqual({ sheetId: null, template: campaign });
  });

  it("il giocatore non vede il pulsante di gestione del PDF", () => {
    render(<SheetPdfTab {...props({ sheetTemplate: own })} />);
    expect(screen.queryByRole("button", { name: /PDF/ })).toBeNull();
  });

  it("il GM vede il pulsante per caricare il PDF quando la scheda non ne ha uno", () => {
    render(<SheetPdfTab {...props({ isGm: true, canEdit: true })} />);
    expect(screen.getByRole("button", { name: "Carica il PDF di questa scheda" })).toBeTruthy();
    expect(captured.tab).toBeNull();
    expect(screen.getByText("Nessun PDF per questa scheda.")).toBeTruthy();
  });
});
