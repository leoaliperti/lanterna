import { useEffect, useRef, useState } from "react";
import { deriveDoc, type CampaignView } from "@lanterna/shared";
import { DiceTray, type DiceTrayHandle } from "../dice3d";
import { useRealtimeClient } from "../realtime/RealtimeProvider";
import { commandErrorToast } from "../realtime/errors";
import { getSheet, listSheets } from "../sheets/sheetsApi";
import { Button, Sheet, TextField, useToast } from "../ui";
import { parseBonus, rollRequest } from "./combatLogic";

/** Il tiro che il server ha appena fatto, in attesa dell'animazione. */
interface Landed {
  participantId: string;
  initiative: number;
  bonus: number;
}

/**
 * Popup del giocatore: quando il GM avvia il combattimento, ogni giocatore tira l'iniziativa dei propri token.
 * Il d20 lo tira il server; il tavolo dei dadi lo anima sul valore arrivato (iniziativa meno bonus). Una volta
 * tirata, l'iniziativa resta: la cambia solo il GM.
 */
export function InitiativePrompt({ view }: { view: CampaignView }) {
  const client = useRealtimeClient();
  const toast = useToast();
  const tray = useRef<DiceTrayHandle>(null);
  const me = view.viewer.userId;
  const sceneId = view.activeSceneId;
  const combat = view.combats?.find((c) => c.sceneId === sceneId && c.started) ?? null;
  const own = new Set(view.tokens.filter((t) => t.ownerUserId === me && t.sceneId === sceneId).map((t) => t.id));
  const pending = combat?.participants.find((p) => p.tokenId !== null && own.has(p.tokenId) && p.initiative === null) ?? null;
  const pendingName = pending ? (view.tokens.find((t) => t.id === pending.tokenId)?.name ?? "il tuo token") : "";

  const [bonus, setBonus] = useState("0");
  const [busy, setBusy] = useState(false);
  const [rolling, setRolling] = useState<{ participantId: string; bonus: number } | null>(null);
  const [landed, setLanded] = useState<Landed | null>(null);
  const [shown, setShown] = useState<Landed | null>(null);
  const [dismissed, setDismissed] = useState<string | null>(null);

  // Bonus di iniziativa dalla scheda, se il giocatore ha una sola scheda di personaggio.
  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const mine = (await listSheets(view.campaignId)).filter((s) => s.kind === "pc" && s.ownerUserId === me);
        if (mine.length !== 1) return;
        const rec = await getSheet(view.campaignId, mine[0]!.id);
        if (alive) setBonus(String(deriveDoc(rec.doc).initiative.modifier));
      } catch {
        // Nessun bonus dalla scheda: resta 0, e il giocatore lo scrive a mano.
      }
    })();
    return () => {
      alive = false;
    };
  }, [view.campaignId, me]);

  // Il server ha scritto l'iniziativa: si anima il d20 con il valore che ne è uscito.
  const arrived = rolling ? combat?.participants.find((p) => p.id === rolling.participantId && p.initiative !== null) : undefined;
  useEffect(() => {
    if (!rolling || !arrived || arrived.initiative === null) return;
    const value = Math.min(20, Math.max(1, arrived.initiative - rolling.bonus));
    setLanded({ participantId: rolling.participantId, initiative: arrived.initiative, bonus: rolling.bonus });
    setRolling(null);
    void tray.current?.roll([{ sides: 20, value }]);
  }, [rolling, arrived]);

  const open = (pending !== null && pending.id !== dismissed) || shown !== null || landed !== null;

  async function rollNow() {
    if (!pending || !combat) return;
    const b = parseBonus(bonus);
    if (b === "invalid") {
      toast.show({ title: "Bonus non valido", message: "Un numero intero da -50 a 50.", tone: "warning" });
      return;
    }
    const request = rollRequest(combat.sceneId, [pending.id], { bonus: b, mode: "normal" }, true);
    if (!request) return;
    setBusy(true);
    const r = await client.rollInitiative(request);
    setBusy(false);
    if (!r.ok) {
      toast.show(commandErrorToast(r));
      return;
    }
    setRolling({ participantId: pending.id, bonus: b });
  }

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => {
        if (o) return;
        if (shown) setShown(null);
        if (pending) setDismissed(pending.id);
      }}
      title="Iniziativa"
    >
      <div className="c-prompt">
        {shown ? (
          <p className="t-body">
            Iniziativa di <strong>{pendingName}</strong>: <strong>{shown.initiative}</strong> (d20 {shown.initiative - shown.bonus}
            {shown.bonus !== 0 ? `, bonus ${shown.bonus > 0 ? "+" : ""}${shown.bonus}` : ""}).
          </p>
        ) : rolling ? (
          <p className="t-body">Tiro in corso…</p>
        ) : (
          <>
            <p className="t-body">
              Tira il d20 per l&apos;iniziativa di <strong>{pendingName}</strong>. Il tiro lo fa il server, e una volta tirata non si cambia (la modifica solo il GM).
            </p>
            <TextField label="Bonus al d20" inputMode="numeric" value={bonus} onChange={(e) => setBonus(e.target.value)} autoComplete="off" />
            <Button fullWidth loading={busy} onClick={() => void rollNow()} disabled={!pending}>
              Tira l&apos;iniziativa
            </Button>
          </>
        )}
        <div className="c-prompt__dice">
          <DiceTray
            ref={tray}
            label="Tavolo dei dadi per l'iniziativa"
            onSettled={() => {
              if (landed) {
                setShown(landed);
                setLanded(null);
              }
            }}
          />
        </div>
        {shown ? (
          <Button fullWidth onClick={() => setShown(null)}>
            Chiudi
          </Button>
        ) : null}
      </div>
    </Sheet>
  );
}
