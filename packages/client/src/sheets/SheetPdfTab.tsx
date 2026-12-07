import { useState } from "react";
import { FileText } from "lucide-react";
import type { FormTemplate, SheetDoc } from "@lanterna/shared";
import { Button } from "../ui";
import { FormManager } from "../forms/FormManager";
import { FormTab } from "../forms/FormTab";

export interface SheetPdfTabProps {
  campaignId: string;
  sheetId: string;
  isGm: boolean;
  /** Il giocatore compila solo la sua scheda; il server lo verifica comunque. */
  canEdit: boolean;
  doc: SheetDoc;
  change: (fn: (d: SheetDoc) => SheetDoc) => void;
  /** PDF di questa scheda (se c'è). */
  sheetTemplate: FormTemplate | null;
  /** PDF della campagna: usato quando la scheda non ha il suo. */
  campaignTemplate: FormTemplate | null;
  /** Dopo un caricamento o una calibrazione del PDF di questa scheda. */
  onChanged: () => void;
}

/**
 * Scheda "Modulo" di un personaggio: mostra il PDF della scheda (o, in mancanza, quello della campagna).
 * Il GM vede anche il pulsante per caricare, calibrare o rimuovere il PDF di questa scheda.
 */
export function SheetPdfTab({ campaignId, sheetId, isGm, canEdit, doc, change, sheetTemplate, campaignTemplate, onChanged }: SheetPdfTabProps) {
  const [manage, setManage] = useState(false);
  const own = sheetTemplate !== null;
  const active = sheetTemplate ?? campaignTemplate;

  return (
    <div className="sheet-pdf-tab">
      {isGm ? (
        <div className="sheet-pdf-tab__bar">
          <Button size="sm" variant="gray" icon={<FileText size={16} />} onClick={() => setManage(true)}>
            {own ? "Gestisci il PDF della scheda" : "Carica il PDF di questa scheda"}
          </Button>
        </div>
      ) : null}
      {active ? (
        <FormTab campaignId={campaignId} sheetId={own ? sheetId : null} doc={doc} template={active} canEdit={canEdit} change={change} />
      ) : (
        <p className="t-body a-muted">Nessun PDF per questa scheda.</p>
      )}
      {isGm ? <FormManager open={manage} onOpenChange={setManage} campaignId={campaignId} sheetId={sheetId} onChanged={onChanged} /> : null}
    </div>
  );
}
