import { useEffect, useState } from "react";
import { MAX_ROLL_LABEL_LENGTH, type SaveLogEntry, type RollEntry, type SavePrompt, type SheetDoc } from "@lanterna/shared";
import { useRealtimeClient } from "../realtime/RealtimeProvider";
import { getSheet, sheetErrorMessage } from "../sheets/sheetsApi";
import { ABILITY_LABEL, formulaOf, rollTargetFor } from "../sheets/sheetLogic";
import { useChatStore } from "../chat";
import { useRoll } from "../chat/DiceBar";
import { Button, Sheet } from "../ui";
import { recordSaveOutcome } from "../sheets/saveLog";
import { saveOutcome } from "./areaLogic";

const WAIT_MS = 10_000;

/**
 * Avvisi di tiro salvezza per area d'incantesimo: il server li manda SOLO al proprietario del token colpito.
 * Il giocatore tira il salvezza con la scheda collegata; l'esito (contro la CD del GM) resta in finestra.
 */
export function SavePrompts({ campaignId, userId }: { campaignId: string; userId: string }) {
  const client = useRealtimeClient();
  const [queue, setQueue] = useState<SavePrompt[]>([]);

  useEffect(
    () =>
      client.onEvent((e) => {
        if (e.type !== "message" || e.message.type !== "save.prompt") return;
        const m = e.message;
        setQueue((list) => (list.some((x) => x.id === m.id) ? list : [...list, m]));
      }),
    [client]
  );

  const current = queue[0];
  if (!current) return null;
  return (
    <SavePromptSheet
      key={current.id}
      campaignId={campaignId}
      userId={userId}
      prompt={current}
      onDone={() => setQueue((list) => list.filter((x) => x.id !== current.id))}
    />
  );
}

function SavePromptSheet({ campaignId, userId, prompt, onDone }: { campaignId: string; userId: string; prompt: SavePrompt; onDone: () => void }) {
  const store = useChatStore();
  const send = useRoll(false, []);
  const [phase, setPhase] = useState<"ready" | "rolling" | "done">("ready");
  const [note, setNote] = useState<string | null>(null);
  const [outcome, setOutcome] = useState<string | null>(null);
  const label = `Salvezza ${ABILITY_LABEL[prompt.ability]} vs ${prompt.spell}`.slice(0, MAX_ROLL_LABEL_LENGTH);

  async function roll() {
    if (!prompt.sheetId) {
      setNote("Il personaggio non ha una scheda collegata: chiedi al GM.");
      return;
    }
    const sheetId = prompt.sheetId;
    setPhase("rolling");
    setNote(null);
    let doc: SheetDoc;
    try {
      doc = (await getSheet(campaignId, prompt.sheetId)).doc;
    } catch (err) {
      setNote(sheetErrorMessage(err));
      setPhase("ready");
      return;
    }
    const formula = formulaOf(rollTargetFor(doc, { kind: "save", ability: prompt.ability }));
    if (formula === null) {
      setOutcome("Fallimento automatico: il tiro non si fa.");
      setPhase("done");
      return;
    }
    const off = store.onRoll((entry: RollEntry) => {
      if (entry.authorId !== userId || entry.label !== label) return;
      window.clearTimeout(timer);
      off();
      const result = saveOutcome(entry.total, prompt.dc);
      setOutcome(result.text);
      setPhase("done");
      // L'esito resta anche sulla scheda (data, incantesimo, abilità, totale, CD, riuscito o fallito).
      const log: SaveLogEntry = {
        id: prompt.id,
        at: new Date().toISOString(),
        spell: prompt.spell,
        ability: prompt.ability,
        dc: prompt.dc,
        total: entry.total,
        success: result.success
      };
      recordSaveOutcome(campaignId, sheetId, log).catch((err) => setNote(`Esito non scritto sulla scheda: ${sheetErrorMessage(err)}`));
    });
    const timer = window.setTimeout(() => {
      off();
      setNote("Esito non ricevuto dal server: controlla il registro dei tiri.");
      setPhase("ready");
    }, WAIT_MS);
    const problem = await send(formula, { label, advantage: false });
    if (problem) {
      window.clearTimeout(timer);
      off();
      setNote(problem);
      setPhase("ready");
    }
  }

  return (
    <Sheet open onOpenChange={(o) => !o && onDone()} title="Tiro salvezza">
      <div className="c-form">
        <p className="t-body">
          {prompt.spell}: tiro salvezza di {ABILITY_LABEL[prompt.ability]}, CD {prompt.dc}.
        </p>
        {note ? (
          <p className="t-footnote a-picker__error" role="alert">
            {note}
          </p>
        ) : null}
        {outcome ? <p className="t-body" role="status">{outcome}</p> : null}
        <div className="c-form__actions">
          <Button variant="gray" onClick={onDone}>
            {phase === "done" ? "Chiudi" : "Più tardi"}
          </Button>
          {phase !== "done" ? (
            <Button loading={phase === "rolling"} onClick={() => void roll()}>
              Tira il salvezza
            </Button>
          ) : null}
        </div>
      </div>
    </Sheet>
  );
}
