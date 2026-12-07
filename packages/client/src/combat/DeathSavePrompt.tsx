import { useEffect, useState } from "react";
import { applySheetOp, naturalD20 } from "../sheets/sheetLogic";
import { getSheet, listSheets, saveSheet, sheetErrorMessage, isConflict } from "../sheets/sheetsApi";
import { useChatStore } from "../chat";
import { Button, Sheet, useToast } from "../ui";
import { deathSaveSheet, type CampaignView, type RollEntry } from "@lanterna/shared";

const LABEL = "Tiro contro la morte";

/**
 * Popup del giocatore con un PG privo di sensi, al suo turno: tira il d20 per i tiri contro la morte. Il tiro va al
 * GM sussurrato, quindi lo vedono solo il giocatore e il GM. L'esito (successi, fallimenti, stabile, morte) entra
 * nella scheda: il GM poi lo riporta sul token. Gli altri effetti (9 PF, Stabile) li gestisce la scheda.
 */
export function DeathSavePrompt({ view }: { view: CampaignView }) {
  const store = useChatStore();
  const toast = useToast();
  const me = view.viewer.userId;
  const sceneId = view.activeSceneId;
  const combat = view.combats?.find((c) => c.sceneId === sceneId && c.started) ?? null;
  const turn = combat?.participants.find((p) => p.id === combat.turnId) ?? null;
  const token = turn?.tokenId ? view.tokens.find((t) => t.id === turn.tokenId) : undefined;
  const unconscious = !!token && token.ownerUserId === me && token.conditions.some((c) => c.id === "unconscious");
  const gm = view.members.find((m) => m.role === "admin");
  const key = combat && turn ? `${combat.round}:${turn.id}` : "";

  const [done, setDone] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [sheet, setSheet] = useState<{ id: string; name: string; finished: boolean } | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const open = unconscious && key !== "" && key !== done && !(sheet?.finished ?? false);

  // La scheda di personaggio a cui tirare: quella col nome del token, o l'unica che il giocatore ha.
  useEffect(() => {
    // Ogni turno riparte da zero: messaggio azzerato, scheda riletta (stabile o morto: niente più popup).
    setMessage(null);
    setSheet(null);
    if (!unconscious || key === "") return;
    let alive = true;
    void (async () => {
      try {
        const mine = (await listSheets(view.campaignId)).filter((s) => s.kind === "pc" && s.ownerUserId === me);
        const pick = mine.find((s) => s.name === token?.name) ?? (mine.length === 1 ? mine[0] : undefined);
        if (!pick) {
          if (alive) setSheet(null);
          return;
        }
        const rec = await getSheet(view.campaignId, pick.id);
        const hp = rec.doc.sheet.hp;
        if (alive) setSheet({ id: pick.id, name: pick.name, finished: hp.stable || hp.dead });
      } catch {
        if (alive) setSheet(null);
      }
    })();
    return () => {
      alive = false;
    };
  }, [unconscious, key, view.campaignId, me, token?.name]);

  async function roll() {
    if (!sheet || !gm || busy) return;
    setBusy(true);
    setMessage(null);
    let off: (() => void) | null = null;
    const finish = (entry: RollEntry) => {
      off?.();
      void (async () => {
        const natural = naturalD20(entry);
        if (natural === null) return;
        try {
          const rec = await getSheet(view.campaignId, sheet.id);
          const next = applySheetOp(rec.doc, (s, c) => deathSaveSheet(s, c, natural, entry.total));
          await saveSheet(view.campaignId, sheet.id, { version: rec.version, doc: next });
          setDone(key);
          setMessage(`Tiro: ${entry.total} (d20 ${natural}). La scheda è aggiornata.`);
        } catch (err) {
          setMessage(isConflict(err) ? "La scheda è cambiata nel frattempo: riprova." : sheetErrorMessage(err));
        } finally {
          setBusy(false);
        }
      })();
    };
    off = store.onRoll((entry) => {
      if (entry.authorId === me && entry.label === LABEL) finish(entry);
    });
    const r = await store.sendRoll({ formula: "1d20", visibility: "whisper", whisperTo: gm!.userId, label: LABEL });
    if (!r.ok) {
      off();
      setBusy(false);
      toast.show({ title: "Tiro non inviato", message: r.message, tone: "warning" });
    }
  }

  return (
    <Sheet open={open} onOpenChange={(o) => !o && setDone(key)} title="Tiro contro la morte">
      <div className="c-prompt">
        <p className="t-body">
          <strong>{token?.name ?? "Il tuo personaggio"}</strong> è privo di sensi. Tira il d20: il tiro lo vedete solo tu e il GM.
        </p>
        {sheet ? null : <p className="t-footnote a-muted">Non trovo una scheda del tuo personaggio: il tiro non si può registrare.</p>}
        {message ? <p className="t-body">{message}</p> : null}
        <Button fullWidth loading={busy} disabled={!sheet || !gm || busy || message !== null} onClick={() => void roll()}>
          Tira il d20
        </Button>
      </div>
    </Sheet>
  );
}
