import { useEffect, useState } from "react";
import { deriveDoc, type SheetDoc, type TokenView } from "@lanterna/shared";
import { Button, Sheet } from "../ui";
import { attackFormulaOf, damageFormulaOf, attackTargetOf, sheetForToken, signed, rollTargetFor } from "./sheetLogic";
import { getSheet, sheetErrorMessage } from "./sheetsApi";
import { useSheetRoll } from "./useSheetRoll";
import { useSheets } from "./SheetsProvider";
import "./sheets.css";

export interface TokenRollsSheetProps {
  token: TokenView | null;
  onClose: () => void;
}

/**
 * Tiri di attacco e danno di un token, dalla mappa. Usa la scheda collegata (GM) o la propria (giocatore):
 * le formule vengono dalla scheda, l'esito dal server (`roll.request`). Non mostra mai CA o dati dei bersagli.
 */
export function TokenRollsSheet({ token, onClose }: TokenRollsSheetProps) {
  const { campaignId, user, isGm, sheets } = useSheets();
  const summary = token ? sheetForToken(token, sheets, { userId: user.id, isGm }) : null;
  const summaryId = summary?.id ?? null;
  const summaryVersion = summary?.version ?? 0;
  const [doc, setDoc] = useState<SheetDoc | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setDoc(null);
    setError(null);
    if (!summaryId) return;
    let alive = true;
    getSheet(campaignId, summaryId)
      .then((r) => alive && setDoc(r.doc))
      .catch((e) => alive && setError(sheetErrorMessage(e)));
    return () => {
      alive = false;
    };
  }, [campaignId, summaryId, summaryVersion]);

  return (
    <Sheet open={token !== null} onOpenChange={(o) => !o && onClose()} title={token ? `Tiri: ${token.name}` : "Tiri"}>
      {!summary ? (
        <p className="t-footnote a-muted">Nessuna scheda collegata a questo token.</p>
      ) : error ? (
        <p className="t-footnote a-picker__error" role="alert">
          {error}
        </p>
      ) : doc ? (
        <RollsList doc={doc} />
      ) : (
        <p className="t-footnote a-muted">Carico la scheda...</p>
      )}
    </Sheet>
  );
}

function engineCasters(doc: SheetDoc) {
  try {
    return deriveDoc(doc).spellcasting;
  } catch {
    return [];
  }
}

function RollsList({ doc }: { doc: SheetDoc }) {
  const roller = useSheetRoll(doc);
  const attacks = doc.extras.attacks;
  const casters = engineCasters(doc);
  if (attacks.length === 0 && casters.length === 0) return <p className="t-footnote a-muted">La scheda non ha attacchi.</p>;
  return (
    <div className="s-stack">
      {attacks.length > 0 ? (
        <ul className="s-facts" aria-label="Attacchi">
          {attacks.map((a) => {
            const spec = rollTargetFor(doc, attackTargetOf(a));
            const dmg = damageFormulaOf(a);
            return (
              <li key={a.id}>
                <span className="t-subhead">{a.name}</span>
                <Button
                  size="sm"
                  variant="tinted"
                  disabled={attackFormulaOf(doc, a) === null}
                  aria-label={`Attacco con ${a.name}, ${signed(spec.modifier)}`}
                  onClick={() => void roller.rollTarget(attackTargetOf(a), `Attacco: ${a.name}`)}
                >
                  Attacco {signed(spec.modifier)}
                </Button>
                {dmg ? (
                  <Button
                    size="sm"
                    variant="gray"
                    aria-label={`Danno di ${a.name}, ${dmg}`}
                    onClick={() => void roller.rollFormula(dmg, `Danno: ${a.name}`)}
                  >
                    Danno {dmg}
                    {a.damageType ? ` ${a.damageType}` : ""}
                  </Button>
                ) : null}
              </li>
            );
          })}
        </ul>
      ) : null}
      {casters.map((c) => (
        <Button
          key={c.classId}
          size="sm"
          variant="tinted"
          aria-label={`Attacco con incantesimo (${c.classId}), ${signed(c.attack.modifier)}`}
          onClick={() => void roller.rollTarget({ kind: "spellAttack", classId: c.classId }, `Attacco con incantesimo (${c.classId})`)}
        >
          Incantesimo ({c.classId}) {signed(c.attack.modifier)}
        </Button>
      ))}
    </div>
  );
}
