import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from "react";
import { defaultTtlMs, type Ability, type CampaignView, type CastShape, type EphemeralAudience, type Shape } from "@lanterna/shared";
import type { MapCanvasHandle, MapEphemeral, MapPulse, Point, ShapePhase } from "../map";
import { commandErrorToast } from "../realtime/errors";
import { useRealtimeClient } from "../realtime/RealtimeProvider";
import { useToast } from "../ui";
import { AlertDeduper, alertKey, presentAlert } from "./alerts";
import { EphemeralStore, isShapeMessage, shapesOfScene } from "./ephemeralStore";

/** Quanto resta visibile il richiamo sul token (il disegno dura meno: serve a non perderlo se la scheda era in secondo piano). */
const PULSE_LIFETIME_MS = 2500;
/** Pausa minima fra due invii durante il trascinamento (il server accetta ~10 al secondo). */
const DRAFT_INTERVAL_MS = 120;
/** Lo spettro dura quanto il trascinamento (o fino a Invio). Il server non accetta più di 30 s. */
const GHOST_DRAG_TTL_MS = 30_000;
/** Spostamento da tastiera fuori dal combattimento: lo spettro dura poco; in combattimento resta fino a Invio (o 30 s). */
const GHOST_KEY_TTL_MS = 8_000;
/** Un'area lanciata resta sulla mappa per questo tempo (il server accetta fino a 30 s). */
const AREA_TTL_MS = 20_000;

/** Lo spettro di un token mosso: dov'era all'inizio dello spostamento. Visibile a tutti (il server lo ritaglia per la nebbia). */
export interface GhostHandlers {
  onMoveStart: (tokenId: string, from: Point, size: number) => void;
  onMoveEnd: (tokenId: string) => void;
  onNudge: (tokenId: string, from: Point, size: number) => void;
  onMoveConfirm: () => boolean;
}

export interface CombatFeed {
  /** Forme effimere vive sulla scena mostrata (ricevute e create qui). */
  shapes: MapEphemeral[];
  pulses: MapPulse[];
  audience: EphemeralAudience;
  setAudience: (a: EphemeralAudience) => void;
  onShape: (shape: Shape, phase: ShapePhase) => void;
  onShapeCancel: () => void;
  /** Spettri dei token in movimento (da passare alla mappa). */
  ghostHandlers: GhostHandlers;
  /** Lancia un'area d'incantesimo (solo GM): si mostra a tutti (ritagliata per la nebbia) e il server avvisa i proprietari dei token dentro. */
  castArea: (shape: CastShape, cast: { spell: string; ability: Ability; dc: number }) => void;
}

interface FeedOptions {
  view: CampaignView;
  /** Scena mostrata (quella su cui si disegna). */
  sceneId: string | null;
  mapRef: RefObject<MapCanvasHandle | null>;
}

const newId = () => crypto.randomUUID();

/**
 * Collega la mappa al combattimento in tempo reale: forme effimere in arrivo, avvisi (toast leggero e richiamo
 * sul token, senza doppioni) e invio delle misure pubbliche. Le misure PRIVATE non partono mai dal client.
 */
export function useCombatFeed({ view, sceneId, mapRef }: FeedOptions): CombatFeed {
  const client = useRealtimeClient();
  const toast = useToast();
  const self = view.viewer.userId;
  const store = useMemo(() => new EphemeralStore(), []);
  const deduper = useMemo(() => new AlertDeduper(), []);
  const shapes = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  const [pulses, setPulses] = useState<MapPulse[]>([]);
  const [audience, setAudience] = useState<EphemeralAudience>("private");
  const audienceRef = useRef(audience);
  audienceRef.current = audience;
  const viewRef = useRef(view);
  viewRef.current = view;
  const sceneRef = useRef(sceneId);
  sceneRef.current = sceneId;
  const current = useRef<{ id: string | null; last: number }>({ id: null, last: 0 });

  useEffect(() => () => store.dispose(), [store]);

  // Un cambio di scena toglie le misure in corso (e quelle ancora vive: appartenevano alla scena di prima).
  useEffect(() => {
    current.current = { id: null, last: 0 };
  }, [sceneId]);

  useEffect(
    () =>
      client.onEvent((e) => {
        if (e.type === "message" && isShapeMessage(e.message)) {
          store.receive(e.message);
          return;
        }
        if (e.type !== "alert") return;
        if (!deduper.accept(e.alert)) return;
        const alert = e.alert;
        const v = viewRef.current;
        const participant = alert.type === "combat.turn" ? v.combats?.find((c) => c.sceneId === alert.sceneId)?.participants.find((p) => p.id === alert.participantId) : undefined;
        const shown = presentAlert(alert, v.tokens, participant?.name);
        toast.show(shown.toast);
        const pulse = shown.pulse;
        if (pulse) {
          const key = `${alertKey(alert)}|${Date.now()}`;
          setPulses((list) => [...list, { key, ...pulse }]);
          setTimeout(() => setPulses((list) => list.filter((p) => p.key !== key)), PULSE_LIFETIME_MS);
        }
      }),
    [client, store, deduper, toast]
  );

  const onShape = useCallback(
    (shape: Shape, phase: ShapePhase) => {
      const scene = sceneRef.current;
      if (!scene) return;
      const aud = audienceRef.current;
      const transient = shape.kind === "ping" || shape.kind === "arrow";
      if (aud === "private") {
        // Misura privata: niente al server. Frecce e ping non hanno una "bozza": si vedono qui per qualche secondo.
        if (phase === "end" && transient) store.add({ id: newId(), authorId: self, sceneId: scene, shape, ttlMs: defaultTtlMs(shape) });
        return;
      }
      const state = current.current;
      if (phase === "draft") {
        const now = Date.now();
        if (now - state.last < DRAFT_INTERVAL_MS) return;
        state.last = now;
        state.id ??= newId();
        void client.showEphemeral({ id: state.id, sceneId: scene, audience: aud, shape });
        return;
      }
      const id = state.id ?? newId();
      state.id = null;
      const ttlMs = defaultTtlMs(shape);
      // L'autore non riceve la propria forma dal server: la tiene qui, con la stessa scadenza degli altri.
      store.add({ id, authorId: self, sceneId: scene, shape, ttlMs });
      mapRef.current?.clearMeasure();
      void client.showEphemeral({ id, sceneId: scene, audience: aud, shape, ttlMs }).then((r) => {
        if (!r.ok) {
          store.remove(self, id);
          toast.show(commandErrorToast(r));
        }
      });
    },
    [client, store, self, mapRef, toast]
  );

  const onShapeCancel = useCallback(() => {
    const id = current.current.id;
    current.current.id = null;
    if (id) void client.clearEphemeral(id);
  }, [client]);

  /* Spettri: un token per voce, con la scadenza che il server applica. Lo spostamento non sposta lo spettro: resta dov'era. */
  const ghosts = useRef(new Map<string, { id: string; until: number }>());
  const hideGhost = useCallback(
    (tokenId: string) => {
      const ghost = ghosts.current.get(tokenId);
      if (!ghost) return;
      ghosts.current.delete(tokenId);
      store.remove(self, ghost.id);
      void client.clearEphemeral(ghost.id);
    },
    [client, store, self]
  );
  const showGhost = useCallback(
    (tokenId: string, from: Point, size: number, ttlMs: number, keepExisting: boolean) => {
      const scene = sceneRef.current;
      const cell = viewRef.current.scenes.find((s) => s.id === scene)?.grid.cellSize ?? 0;
      if (!scene || cell <= 0) return;
      const live = ghosts.current.get(tokenId);
      if (live && keepExisting && live.until > Date.now()) return; // già lì: resta la partenza originale
      hideGhost(tokenId);
      const id = newId();
      ghosts.current.set(tokenId, { id, until: Date.now() + ttlMs });
      const shape: Shape = { kind: "ghost", x: from.x, y: from.y, radius: (size * cell) / 2 };
      store.add({ id, authorId: self, sceneId: scene, shape, ttlMs });
      void client.showEphemeral({ id, sceneId: scene, audience: "all", shape, ttlMs });
    },
    [client, store, self, hideGhost]
  );
  const ghostHandlers = useMemo<GhostHandlers>(
    () => ({
      onMoveStart: (tokenId, from, size) => showGhost(tokenId, from, size, GHOST_DRAG_TTL_MS, false),
      onMoveEnd: (tokenId) => hideGhost(tokenId),
      onNudge: (tokenId, from, size) => {
        const v = viewRef.current;
        const inCombat = v.combats?.some((c) => c.sceneId === sceneRef.current && c.started) ?? false;
        showGhost(tokenId, from, size, inCombat ? GHOST_DRAG_TTL_MS : GHOST_KEY_TTL_MS, true);
      },
      onMoveConfirm: () => {
        const ids = [...ghosts.current.keys()];
        for (const tokenId of ids) hideGhost(tokenId);
        return ids.length > 0;
      }
    }),
    [showGhost, hideGhost]
  );

  const castArea = useCallback(
    (shape: CastShape, cast: { spell: string; ability: Ability; dc: number }) => {
      const scene = sceneRef.current;
      if (!scene) return;
      const id = newId();
      store.add({ id, authorId: self, sceneId: scene, shape, ttlMs: AREA_TTL_MS });
      void client.showEphemeral({ id, sceneId: scene, audience: "all", shape, ttlMs: AREA_TTL_MS }).then((r) => {
        if (!r.ok) {
          store.remove(self, id);
          toast.show(commandErrorToast(r));
        }
      });
      void client.castArea({ sceneId: scene, shape, spell: cast.spell, ability: cast.ability, dc: cast.dc }).then((r) => {
        if (!r.ok) toast.show(commandErrorToast(r));
      });
    },
    [client, store, self, toast]
  );

  const live = useMemo(() => shapesOfScene(shapes, sceneId), [shapes, sceneId]);
  return { shapes: live, pulses, audience, setAudience, onShape, onShapeCancel, ghostHandlers, castArea };
}
