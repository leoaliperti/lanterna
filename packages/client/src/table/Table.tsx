import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CloudFog, Crosshair, Eye, EyeOff, Layers, Library, Map as MapIcon, MessageSquare, Pencil, Redo2, History, ScrollText, Shapes, ShieldCheck, Swords, Trash2, Undo2, Users, WifiOff } from "lucide-react";
import type { CampaignView, FogShape, LightLevel, TerrainVisibility, TokenView, WallPatch } from "@lanterna/shared";
import { userErrorMessage, type SessionUser } from "../api/client";
import { MapCanvas, type MapCanvasHandle, type Point, type PropPatchDraft } from "../map";
import { fogShapeCommand, fogTarget, type FogMode } from "../fog/fogLogic";
import { cellsOfShape, terrainCommands } from "../map/terrain";
import { wallAddCommand, wallRemoveCommand, wallUpdateCommand } from "../fog/wallLogic";
import { Button, IconButton, Material, PointMenu, Spinner, useToast, type MenuItemSpec } from "../ui";
import { ActionButtons } from "../combat/ActionButtons";
import { ActionSheet, isInCombat, type ActionRequest } from "../combat/ActionSheet";
import { InitiativePrompt } from "../combat/InitiativePrompt";
import { DeathSavePrompt } from "../combat/DeathSavePrompt";
import { addTokenCommand, combatOf, tokensToAdd, turnTokenId } from "../combat/combatLogic";
import { CombatModeBar } from "../combat/CombatModeBar";
import { GameLogPanel } from "../log/GameLogPanel";
import { InitiativePanel } from "../combat/InitiativePanel";
import { ACTION_LABELS, actionForKey, isTypingTarget, type ActionKind } from "../combat/selectionLogic";
import { TargetsPanel } from "../combat/TargetsPanel";
import { useCombatFeed } from "../combat/useCombatFeed";
import { SpellAreaDialog } from "../combat/SpellAreaDialog";
import { SavePrompts } from "../combat/SavePrompts";
import type { SpellAreaPlan } from "../combat/areaLogic";
import { isCastShape } from "@lanterna/shared";
import { EmptyState } from "../screens/EmptyState";
import { SheetWorkspace, SheetsPanel, SheetsProvider, TokenRollsSheet } from "../sheets";
import { LibraryPanel } from "../library/LibraryPanel";
import { useCommands, useRealtimeState } from "../realtime/RealtimeProvider";
import { ChatLive, ChatPanel, ChatProvider, DiceOverlay, useChat, useChatShortcuts, useChatStore } from "../chat";
import { fogOfScene, sceneToShow, tokensOfScene, toMapFog, toMapScene, toMapWalls } from "./adapter";
import { ConnectionBanner, ConnectionDot } from "./ConnectionStatus";
import { useFogControls, validTargets } from "./fogControls";
import { FogPanel } from "./FogPanel";
import { FogToolbar } from "./FogToolbar";
import { useSight } from "./useSight";
import { permissionsFor } from "./permissions";
import { SceneForm } from "./SceneForm";
import { PropsPanel } from "./PropsPanel";
import { ScenePanel } from "./ScenePanel";
import { useHistoryShortcuts } from "./shortcuts";
import { ShortcutsHelp } from "./ShortcutsHelp";
import { useHelpShortcut } from "./shortcutRegistry";
import { LIBRARY_DRAG_TYPE, draggedItem, dropCommand, setDraggedItem } from "../library/libraryLogic";
import { createLinkedSheet } from "../library/linkedSheet";
import { TableFrame } from "./TableFrame";
import { GameClock } from "./GameClock";
import { TokenEditor } from "./TokenEditor";
import { TokenPanel } from "./TokenPanel";
import { ViewFrame } from "../windows/ViewFrame";
import { WindowsMenu } from "../windows/WindowsMenu";
import type { SecondaryRoute } from "../windows/routes";
import "./table.css";

/**
 * Finestre multiple (M9): il tavolo completo o solo la mappa in una finestra a parte.
 * `mapOnly` riusa la stessa mappa (e gli stessi strumenti del GM) senza barra ne' pannello.
 */
export interface MapOnlyLayout {
  /** Titolo della finestra. */
  title: string;
  /** Scena fissa (`#/view/scene/<id>`): il GM la guarda senza cambiare quella dei giocatori. */
  sceneId?: string | null;
  /** Vista giocatore: nessuna interazione, la connessione e' gia' in sola lettura sul server. */
  readOnly?: boolean;
  /** Vista giocatore: identita' con cui chiedere le tessere della mappa (`?viewAs=`). */
  tilesAs?: string | null;
}

export interface TableProps {
  user: SessionUser;
  /** Nome della campagna finche' non arriva lo stato. */
  campaignName: string;
  /** Solo mappa, in una finestra secondaria. Senza: tavolo completo. */
  mapOnly?: MapOnlyLayout;
}

/** Il tavolo reale: stato dal server, mappa, pannello token e scene, annulla/ripeti. */
export function Table({ user, campaignName, mapOnly }: TableProps) {
  return (
    <ChatProvider selfId={user.id}>
      <TableContent user={user} campaignName={campaignName} mapOnly={mapOnly} />
    </ChatProvider>
  );
}

function TableContent({ user, campaignName, mapOnly }: TableProps) {
  const { view, status, failure } = useRealtimeState();
  const commands = useCommands();
  const connected = status === "connected";
  const readOnly = mapOnly?.readOnly ?? false;

  useHistoryShortcuts({ undo: () => void commands.undo(), redo: () => void commands.redo(), enabled: connected && view !== null && !readOnly });

  const actions = (
    <>
      <ConnectionDot />
      <WindowsMenu view={view} />
      <IconButton label="Annulla (Cmd/Ctrl+Z)" icon={<Undo2 size={20} />} disabled={!connected} onClick={() => void commands.undo()} />
      <IconButton label="Ripeti (Maiusc+Cmd/Ctrl+Z)" icon={<Redo2 size={20} />} disabled={!connected} onClick={() => void commands.redo()} />
    </>
  );

  if (mapOnly) {
    const viewing = readOnly && view ? (view.members.find((m) => m.userId === view.viewer.userId)?.displayName ?? null) : null;
    return (
      <ViewFrame title={mapOnly.title} layout="map" viewingAs={viewing}>
        {view ? (
          <SheetsProvider campaignId={view.campaignId} user={user} syncTokens={false}>
            <LiveTable user={user} view={view} actions={null} mapOnly={mapOnly} />
          </SheetsProvider>
        ) : failure ? (
          <EmptyState icon={<WifiOff size={36} />} title="Impossibile aprire la vista" description="Controlla il messaggio qui sotto, poi chiudi la finestra o ricaricala." />
        ) : (
          <Spinner label="Connessione al tavolo" size="lg" />
        )}
      </ViewFrame>
    );
  }

  if (!view) {
    return (
      <TableFrame user={user} title={campaignName} actions={<ConnectionDot />} banner={<ConnectionBanner />}>
        {failure ? (
          <EmptyState icon={<WifiOff size={36} />} title="Impossibile aprire il tavolo" description="Controlla il messaggio qui sopra, poi ricarica la pagina." />
        ) : (
          <Spinner label="Connessione al tavolo" size="lg" />
        )}
      </TableFrame>
    );
  }
  return (
    <SheetsProvider campaignId={view.campaignId} user={user}>
      <LiveTable user={user} view={view} actions={actions} />
    </SheetsProvider>
  );
}

interface LiveProps {
  user: SessionUser;
  view: CampaignView;
  actions: React.ReactNode;
  mapOnly?: MapOnlyLayout;
}

function LiveTable({ user, view, actions, mapOnly }: LiveProps) {
  const commands = useCommands();
  const { run } = commands;
  const toast = useToast();
  const readOnly = mapOnly?.readOnly ?? false;
  const basePerms = permissionsFor(view);
  // Sola lettura (vista giocatore): nessuno strumento, nessun trascinamento. Il server rifiuterebbe comunque.
  const perms = readOnly ? { ...basePerms, isGm: false, canMoveToken: () => false, canOpenEditor: () => false } : basePerms;
  const [viewedId, setViewedId] = useState<string | null>(mapOnly?.sceneId ?? null);
  const [selected, setSelected] = useState<readonly string[]>([]);
  const [editor, setEditor] = useState<{ open: boolean; tokenId: string | null }>({ open: false, tokenId: null });
  const [sceneForm, setSceneForm] = useState<"create" | "edit" | null>(null);
  const [action, setAction] = useState<ActionRequest | null>(null);
  // Area d'incantesimo (solo GM): prima il modulo, poi il piazzamento sulla mappa.
  const [areaFormOpen, setAreaFormOpen] = useState(false);
  const [areaPlan, setAreaPlan] = useState<SpellAreaPlan | null>(null);
  // Modalità combattimento: barra dei turni sempre visibile in alto (solo in questa finestra).
  const [combatMode, setCombatMode] = useState(false);
  const [rollsTokenId, setRollsTokenId] = useState<string | null>(null);
  const [menu, setMenu] = useState<{ x: number; y: number; tokenId: string } | null>(null);
  const mapRef = useRef<MapCanvasHandle>(null);
  const chatStore = useChatStore();
  const chat = useChat();
  const focusChat = useCallback(() => chatStore.requestFocus(), [chatStore]);
  useChatShortcuts(focusChat);
  const [helpOpen, setHelpOpen] = useState(false);
  // Scheda del pannello visibile: la scheda Oggetti abilita la modifica degli oggetti sulla mappa.
  const [visibleTab, setVisibleTab] = useState<string | null>(null);
  const openHelp = useCallback(() => setHelpOpen(true), []);
  useHelpShortcut(openHelp);
  const onVisibleTab = useCallback(
    (tab: string | null) => {
      setVisibleTab(tab);
      chatStore.setPanelVisible(tab === "chat");
    },
    [chatStore]
  );
  const focusRequest = useMemo(() => ({ tab: "chat", nonce: chat.focusNonce }), [chat.focusNonce]);

  // Il GM guarda la scena che sceglie; senza scelta (e senza scena in gioco) la prima.
  const wanted = viewedId ?? (view.activeSceneId ? null : (view.scenes[0]?.id ?? null));
  const scene = sceneToShow(view, wanted);
  const controls = useFogControls();
  const players = useMemo(() => view.members.filter((m) => m.role === "player"), [view.members]);
  const fogView = scene ? fogOfScene(view, scene.id) : null;
  const combat = combatOf(view, scene?.id ?? null);
  const turnToken = turnTokenId(combat);
  const feed = useCombatFeed({ view, sceneId: scene?.id ?? null, mapRef });
  const wallTool = controls.tool.tool === "wall";
  const mapFog = useMemo(
    () => (scene ? toMapFog(view, scene, { viewAs: controls.viewAs, showVeil: controls.veil, tilesAs: mapOnly?.tilesAs ?? null }) : null),
    // La nebbia cambia solo con `fogs`, la scena o le scelte del GM: non a ogni movimento di token.
    [view.fogs, view.campaignId, view.viewer.role, scene, controls.viewAs, controls.veil, mapOnly?.tilesAs]
  );
  const mapWalls = useMemo(() => (scene ? toMapWalls(view.walls, scene.id) : []), [view.walls, scene]);
  // Il GM che seleziona un token con vista ne vede la vista anche con l'interruttore spento.
  const sightFocusId = perms.isGm && selected.length === 1 && view.tokens.some((t) => t.id === selected[0] && t.vision) ? selected[0]! : null;
  const sight = useSight(view, scene, controls.sight || sightFocusId !== null, controls.sight ? null : sightFocusId);
  const mapScene = useMemo(() => {
    if (!scene) return null;
    const s = toMapScene(view, scene, {
      fog: mapFog,
      walls: mapWalls,
      wallsVisible: perms.isGm ? controls.walls || wallTool : false,
      sight,
      ephemerals: feed.shapes,
      pulses: feed.pulses,
      turnTokenId: turnToken
    });
    // Vista giocatore (sola lettura): nessun token trascinabile. Gli oggetti si modificano solo con la scheda aperta.
    return readOnly ? { ...s, movableTokenIds: [], propsEditable: false } : { ...s, propsEditable: visibleTab === "props" && perms.isGm };
  }, [view, scene, mapFog, mapWalls, controls.walls, wallTool, perms.isGm, sight, feed.shapes, feed.pulses, turnToken, readOnly, visibleTab]);
  const hasVisionToken = useMemo(() => (scene ? view.tokens.some((t) => t.sceneId === scene.id && t.vision) : false), [view.tokens, scene]);
  const selectedWall = useMemo(() => mapWalls.find((w) => w.id === controls.selectedWall) ?? null, [mapWalls, controls.selectedWall]);
  const sceneTokens = useMemo(() => (scene ? tokensOfScene(view, scene.id) : []), [view, scene]);

  // Cambio scena o dimensioni: la mappa si adatta di nuovo allo schermo.
  const fitKey = scene ? `${scene.id}|${scene.width}|${scene.height}|${scene.map?.url ?? ""}` : "";
  useEffect(() => {
    if (fitKey) mapRef.current?.fit();
  }, [fitKey]);

  const onClockChange = useCallback((c: { day: number; minute: number }) => void run({ type: "clock.set", day: c.day, minute: c.minute }), [run]);
  const onMoveToken = useCallback((id: string, x: number, y: number) => void run({ type: "token.move", tokenId: id, x, y }), [run]);
  const onPropUpdate = useCallback((propId: string, patch: PropPatchDraft) => void run({ type: "prop.update", propId, patch }), [run]);
  const onResizeToken = useCallback((id: string, size: number) => void run({ type: "token.update", tokenId: id, patch: { size } }), [run]);
  const onRotateToken = useCallback(
    (id: string, deg: number) => void run({ type: "token.update", tokenId: id, patch: { rotation: ((deg % 360) + 360) % 360 } }),
    [run]
  );

  // Strumenti della nebbia e dei muri: solo comandi, la nebbia vera la decide il server.
  const sceneId = scene?.id ?? null;
  const targetIds = validTargets(controls.target, players.map((p) => p.userId));
  const targetKey = targetIds.join(",");
  const onFogShape = useCallback(
    (shape: FogShape, mode: FogMode) => {
      if (sceneId) void run(fogShapeCommand(mode, sceneId, shape, fogTarget(targetKey ? targetKey.split(",") : [])));
    },
    [run, sceneId, targetKey]
  );
  // Terreno difficile: il pennello dipinge (o toglie) le celle; il server riceve solo quelle che cambiano.
  const onTerrainShape = useCallback(
    (shape: FogShape, mode: FogMode) => {
      if (!scene) return;
      const cells = cellsOfShape(shape, scene.grid, scene.width, scene.height);
      for (const cmd of terrainCommands(scene.id, cells, mode === "cover")) void run(cmd);
    },
    [run, scene]
  );
  // Luce per area (M11): il pennello dipinge il livello scelto; il server decide la vista dei giocatori.
  const onLightShape = useCallback(
    (shape: FogShape, level: LightLevel) => {
      if (sceneId) void run({ type: "light.paint", sceneId, shape, level });
    },
    [run, sceneId]
  );
  const onClearLight = useCallback(() => {
    if (sceneId) void run({ type: "light.restore", sceneId, layer: null });
  }, [run, sceneId]);
  // Chi vede il terreno difficile: "giocatori" = tutti i giocatori della campagna.
  const onTerrainVisibility = useCallback(
    (kind: "all" | "gm" | "players") => {
      if (!sceneId) return;
      const visibility: TerrainVisibility =
        kind === "players" ? { kind, userIds: players.map((p) => p.userId) } : { kind };
      if (kind === "players" && visibility.kind === "players" && visibility.userIds.length === 0) return;
      void run({ type: "terrain.setVisibility", sceneId, visibility });
    },
    [run, sceneId, players]
  );
  const onWallAdd = useCallback(
    (a: Point, b: Point, door: boolean) => {
      const cmd = sceneId ? wallAddCommand(crypto.randomUUID(), sceneId, a, b, door) : null;
      if (cmd) void run(cmd);
    },
    [run, sceneId]
  );
  const onWallUpdate = useCallback((id: string, patch: WallPatch) => void run(wallUpdateCommand(id, patch)), [run]);
  const onWallRemove = useCallback((id: string) => void run(wallRemoveCommand(id)), [run]);

  const selectedToken = selected.length === 1 ? (view.tokens.find((t) => t.id === selected[0]) ?? null) : null;

  const openAction = useCallback(
    (kind: ActionKind, tokenIds: readonly string[], conditionId?: string) => {
      if (tokenIds.length > 0) setAction({ kind, tokenIds, conditionId, inCombat: isInCombat(view, tokenIds) });
    },
    [view]
  );
  // Scorciatoie delle azioni (solo GM, con il focus sulla mappa e almeno un token selezionato).
  const onMapKey = (key: string): boolean => {
    if (!perms.isGm || selected.length === 0 || isTypingTarget(document.activeElement)) return false;
    if (key.toLowerCase() === "m") {
      setEditor({ open: true, tokenId: selected[0]! });
      return true;
    }
    const kind = actionForKey(key);
    if (!kind) return false;
    openAction(kind, selected);
    return true;
  };
  const onContextMenu = (x: number, y: number, tokenId: string | null) => {
    if (!tokenId) {
      setMenu(null);
      return;
    }
    setMenu({ x, y, tokenId });
  };
  const menuItems = (): MenuItemSpec[] => {
    const token = menu ? view.tokens.find((t) => t.id === menu.tokenId) : null;
    if (!menu || !token) return [];
    const ids = selected.includes(token.id) ? selected : [token.id];
    if (!perms.isGm) {
      return perms.canOpenEditor(token) ? [{ id: "edit", label: "Condizioni", icon: <Pencil size={16} />, onSelect: () => setEditor({ open: true, tokenId: token.id }) }] : [];
    }
    const act = (kind: ActionKind, key: string | null): MenuItemSpec => ({
      id: kind,
      label: key ? `${ACTION_LABELS[kind]} (${key})` : ACTION_LABELS[kind],
      onSelect: () => openAction(kind, ids),
    });
    const inCombat = combat?.participants.some((p) => p.tokenId === token.id) ?? false;
    return [
      act("damage", "X"),
      act("heal", "H"),
      act("condition", "K"),
      act("effect", "E"),
      act("move", null),
      ...(scene && !inCombat && tokensToAdd([token], scene.id, combat).length > 0
        ? [{ id: "combat", label: "Aggiungi al combattimento", icon: <Swords size={16} />, onSelect: () => void run(addTokenCommand(crypto.randomUUID(), scene.id, token.id)) } satisfies MenuItemSpec]
        : []),
      { id: "edit", label: "Modifica (M)", icon: <Pencil size={16} />, onSelect: () => setEditor({ open: true, tokenId: token.id }) },
      {
        id: "hide",
        label: token.hidden ? "Rivela" : "Nascondi",
        icon: token.hidden ? <Eye size={16} /> : <EyeOff size={16} />,
        onSelect: () => void run({ type: "token.update", tokenId: token.id, patch: { hidden: !token.hidden } })
      },
      { id: "delete", label: "Elimina", icon: <Trash2 size={16} />, destructive: true, onSelect: () => void run({ type: "token.delete", tokenId: token.id }) }
    ];
  };
  const audienceOptions = perms.isGm
    ? [
        { value: "private", label: "Solo io" },
        { value: "all", label: "Tutti" }
      ]
    : [
        { value: "private", label: "Solo io" },
        { value: "gm", label: "Solo GM" },
        { value: "all", label: "Tutti" }
      ];

  const openToken = (t: TokenView) => {
    mapRef.current?.centerOn({ x: t.x, y: t.y });
    if (perms.canOpenEditor(t)) setEditor({ open: true, tokenId: t.id });
  };

  const tabs = ({ closeSheet }: { closeSheet: () => void }) => [
    {
      id: "chat",
      label: "Chat",
      icon: <MessageSquare size={16} />,
      badge: chat.unread,
      content: <ChatPanel user={user} />
    },
    {
      id: "token",
      label: "Token",
      icon: <Users size={16} />,
      content: (
        <TokenPanel
          view={view}
          tokens={sceneTokens}
          canCreate={perms.canCreateTokens && scene !== null}
          onCreate={() => {
            closeSheet();
            setEditor({ open: true, tokenId: null });
          }}
          onOpen={(t) => {
            closeSheet();
            openToken(t);
          }}
        />
      )
    },
    {
      id: "combat",
      label: "Iniziativa",
      icon: <Swords size={16} />,
      content: <InitiativePanel view={view} scene={scene} selected={selected} />
    },
    ...(perms.isGm
      ? [
          {
            id: "log",
            label: "Registro",
            icon: <History size={16} />,
            content: <GameLogPanel campaignId={view.campaignId} />
          }
        ]
      : []),
    ...(perms.isGm && scene
      ? [
          {
            id: "targets",
            label: "Bersagli",
            icon: <Crosshair size={16} />,
            content: <TargetsPanel view={view} scene={scene} selected={selected} onSelect={(ids) => mapRef.current?.setSelection(ids)} onAction={(kind) => openAction(kind, selected)} />
          }
        ]
      : []),
    {
      id: "sheets",
      label: "Schede",
      icon: <ScrollText size={16} />,
      content: <SheetsPanel onOpened={closeSheet} />
    },
    {
      id: "library",
      label: "Libreria",
      icon: <Library size={16} />,
      content: <LibraryPanel view={view} scene={scene} tokens={sceneTokens} onAdded={closeSheet} canEdit={user.role === "admin"} />
    },
    ...(perms.isGm && scene
      ? [
          {
            id: "fog",
            label: "Terreno",
            icon: <CloudFog size={16} />,
            content: <FogPanel view={view} scene={scene} controls={controls} />
          },
          {
            id: "props",
            label: "Oggetti",
            icon: <Shapes size={16} />,
            content: <PropsPanel view={view} scene={scene} />
          }
        ]
      : []),
    ...(perms.canManageScenes
      ? [
          {
            id: "scene",
            label: "Scena",
            icon: <Layers size={16} />,
            content: <ScenePanel view={view} shown={scene} onShow={setViewedId} />
          }
        ]
      : [])
  ];

  // "Apri in nuova finestra" per le schede del pannello che hanno una vista propria (M9).
  const tabWindows: Record<string, SecondaryRoute> = {
    chat: { kind: "chat" },
    sheets: { kind: "notes" },
    combat: { kind: "combat" },
    ...(scene && perms.isGm ? { scene: { kind: "scene", sceneId: scene.id } as SecondaryRoute } : {})
  };

  const body = (
    <>
      {mapScene && scene ? (
        <div
          className="a-map__live"
          onDragOver={
            perms.isGm && !readOnly
              ? (e) => {
                  if (e.dataTransfer.types.includes(LIBRARY_DRAG_TYPE)) {
                    e.preventDefault();
                    e.dataTransfer.dropEffect = "copy";
                  }
                }
              : undefined
          }
          onDrop={
            perms.isGm && !readOnly
              ? (e) => {
                  const item = draggedItem();
                  if (!item || !e.dataTransfer.types.includes(LIBRARY_DRAG_TYPE)) return;
                  e.preventDefault();
                  setDraggedItem(null);
                  const at = mapRef.current?.clientToMap(e.clientX, e.clientY);
                  if (!at) return;
                  const id = crypto.randomUUID();
                  void run(dropCommand(item, scene, at, id)).then(async (ok) => {
                    if (!ok) return;
                    try {
                      await createLinkedSheet(view.campaignId, item, id);
                    } catch (err) {
                      toast.show({ title: "Token messo in scena, ma la scheda non è stata creata", message: userErrorMessage(err), tone: "danger" });
                    }
                  });
                }
              : undefined
          }
        >
          <MapCanvas
            ref={mapRef}
            {...mapScene}
            label={`Mappa: ${scene.name}`}
            onMoveToken={readOnly ? undefined : onMoveToken}
            onPropUpdate={readOnly ? undefined : onPropUpdate}
            {...(readOnly ? {} : feed.ghostHandlers)}
            onResizeToken={perms.isGm ? onResizeToken : undefined}
            onRotateToken={perms.isGm ? onRotateToken : undefined}
            onSelectionChange={setSelected}
            onFogShape={perms.isGm ? onFogShape : undefined}
            onTerrainShape={perms.isGm ? onTerrainShape : undefined}
            onLightShape={perms.isGm ? onLightShape : undefined}
            onWallAdd={perms.isGm ? onWallAdd : undefined}
            onWallUpdate={perms.isGm ? onWallUpdate : undefined}
            onWallRemove={perms.isGm ? onWallRemove : undefined}
            onWallSelect={controls.setSelectedWall}
            onToolStateChange={controls.setTool}
            onShape={readOnly ? undefined : feed.onShape}
            onShapeCancel={readOnly ? undefined : feed.onShapeCancel}
            onContextMenu={readOnly ? undefined : onContextMenu}
            onKey={readOnly ? undefined : onMapKey}
            onSpellArea={perms.isGm && !readOnly ? () => setAreaFormOpen(true) : undefined}
            onAreaConfirm={(shape) => {
              if (!areaPlan || !isCastShape(shape)) return;
              feed.castArea(shape, areaPlan);
              setAreaPlan(null);
              mapRef.current?.setAreaPlacement(null);
            }}
            onAreaCancel={() => setAreaPlan(null)}
            measureAudience={{ value: feed.audience, options: audienceOptions, onChange: (v) => feed.setAudience(v as typeof feed.audience) }}
          />
          <FogToolbar
            canvas={mapRef}
            controls={controls}
            isGm={perms.isGm}
            hasFog={fogView !== null}
            players={players}
            selectedWall={selectedWall}
            hasVisionToken={hasVisionToken}
            onWallPatch={onWallUpdate}
            onWallRemove={onWallRemove}
            onClearLight={onClearLight}
            terrainVisibility={scene?.difficultVisibility}
            onTerrainVisibility={onTerrainVisibility}
          />
          {perms.isGm && !scene.map ? (
            <Material thickness="regular" className="a-map__hint">
              <p className="t-subhead">Questa scena non ha ancora una mappa.</p>
              <Button size="sm" icon={<MapIcon size={16} />} onClick={() => setSceneForm("edit")}>
                Carica mappa
              </Button>
            </Material>
          ) : null}
          {selectedToken && perms.canOpenEditor(selectedToken) || (perms.isGm && selected.length > 1) ? (
            <Material
              thickness="regular"
              className="a-selbar a-enter"
              role="toolbar"
              aria-label={selectedToken ? `Azioni su ${selectedToken.name}` : `Azioni su ${selected.length} token`}
            >
              <span className="a-selbar__name t-subhead">{selectedToken ? selectedToken.name : `${selected.length} token`}</span>
              {selectedToken ? (
                <Button variant="gray" size="sm" icon={<Pencil size={16} />} onClick={() => setEditor({ open: true, tokenId: selectedToken.id })}>
                  {perms.isGm ? "Modifica" : "Condizioni"}
                </Button>
              ) : null}
              {perms.isGm && selectedToken ? (
                <Button
                  variant="gray"
                  size="sm"
                  icon={selectedToken.hidden ? <Eye size={16} /> : <EyeOff size={16} />}
                  onClick={() => void run({ type: "token.update", tokenId: selectedToken.id, patch: { hidden: !selectedToken.hidden } })}
                >
                  {selectedToken.hidden ? "Rivela" : "Nascondi"}
                </Button>
              ) : null}
              {selectedToken ? (
                <Button variant="gray" size="sm" icon={<Swords size={16} />} onClick={() => setRollsTokenId(selectedToken.id)}>
                  Tiri
                </Button>
              ) : null}
              {perms.isGm ? <ActionButtons onAction={(kind) => openAction(kind, selected)} /> : null}
            </Material>
          ) : null}
        </div>
      ) : perms.isGm ? (
        <EmptyState
          icon={<MapIcon size={36} />}
          title={view.scenes.length === 0 ? "Crea la prima scena" : "Nessuna scena da mostrare"}
          description={
            view.scenes.length === 0
              ? "Una scena è una mappa con la sua griglia e i suoi token. Creala, poi carica l'immagine della mappa."
              : "Scegli una scena dal pannello \"Scena\"."
          }
          action={
            view.scenes.length === 0 ? (
              <Button icon={<Layers size={16} />} onClick={() => setSceneForm("create")}>
                Nuova scena
              </Button>
            ) : undefined
          }
        />
      ) : (
        <EmptyState icon={<MapIcon size={36} />} title="In attesa della mappa" description="Il GM non ha ancora aperto una scena. Comparirà qui appena sarà pronta." />
      )}

      <ShortcutsHelp open={helpOpen} onOpenChange={setHelpOpen} isGm={perms.isGm} />
      {perms.isGm ? null : <InitiativePrompt view={view} />}
      {perms.isGm ? null : <DeathSavePrompt view={view} />}
      {readOnly ? null : (
        <>
          <TokenEditor
            view={view}
            scene={scene}
            canEditLibrary={user.role === "admin"}
            tokenId={editor.tokenId}
            open={editor.open}
            onOpenChange={(open) => setEditor((e) => ({ ...e, open }))}
            onAddEffect={(id, conditionId) => {
              setEditor((e) => ({ ...e, open: false }));
              openAction("effect", [id], conditionId);
            }}
          />
          <TokenRollsSheet token={view.tokens.find((t) => t.id === rollsTokenId) ?? null} onClose={() => setRollsTokenId(null)} />
          <ActionSheet view={view} cellSize={scene?.grid.cellSize ?? 70} request={action} onClose={() => setAction(null)} />
          {perms.isGm && !readOnly ? (
            <SpellAreaDialog
              open={areaFormOpen}
              onClose={() => setAreaFormOpen(false)}
              onStart={(plan) => {
                setAreaFormOpen(false);
                setAreaPlan(plan);
                mapRef.current?.setAreaPlacement(plan.placement);
              }}
            />
          ) : null}
          {readOnly ? null : <SavePrompts campaignId={view.campaignId} userId={view.viewer.userId} />}
          <PointMenu position={menu ? { x: menu.x, y: menu.y } : null} label="Azioni sul token" items={menuItems()} onClose={() => setMenu(null)} />
          <SceneForm
            open={sceneForm !== null}
            onOpenChange={(open) => !open && setSceneForm(null)}
            scene={sceneForm === "edit" ? scene : null}
            onCreated={setViewedId}
          />
        </>
      )}
    </>
  );

  if (mapOnly) {
    return (
      <>
        <DiceOverlay />
        {body}
      </>
    );
  }

  return (
    <TableFrame
      user={user}
      title={view.name}
      actions={actions}
      badge={
        <>
          {perms.isGm ? <span className="a-role-pill t-caption1"><ShieldCheck size={14} aria-hidden="true" /> GM</span> : null}
          <GameClock clock={view.clock} isGm={perms.isGm} onChange={onClockChange} />
          <Button size="sm" variant={combatMode ? "tinted" : "gray"} icon={<Swords size={16} />} aria-pressed={combatMode} onClick={() => setCombatMode((m) => !m)}>
            Combattimento
          </Button>
          {combatMode && scene ? <CombatModeBar view={view} sceneId={scene.id} isGm={perms.isGm} /> : null}
        </>
      }
      banner={<ConnectionBanner />}
      tabs={tabs}
      tabWindows={tabWindows}
      defaultTab="token"
      focusRequest={focusRequest}
      onVisibleTabChange={onVisibleTab}
      panelBadge={chat.unread}
    >
      <ChatLive />
      <DiceOverlay />
      <SheetWorkspace />
      {body}
    </TableFrame>
  );
}
