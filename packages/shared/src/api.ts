import type { ChatLogEntry } from "./protocol/chat.js";
import type { Role } from "./state/schema.js";

/** Tipi delle API REST di campagne e upload (server: packages/server/src/campaigns, uploads). */

export interface CampaignSummary {
  id: string;
  name: string;
  createdAt: string;
  /** Ruolo di chi chiede, nella campagna (`admin` = GM della campagna, `player` = giocatore). Solo in `/campaigns/mine`. */
  role?: Role;
}

/** GET /campaigns (admin) e GET /campaigns/mine (utente autenticato). */
export interface ListCampaignsResponse {
  campaigns: CampaignSummary[];
}

/** POST /campaigns (admin). */
export interface CreateCampaignRequest {
  name: string;
}

export interface CampaignMemberInfo {
  userId: string;
  displayName: string;
  role: Role;
}

/** GET /campaigns/:id/members (admin). */
export interface ListMembersResponse {
  members: CampaignMemberInfo[];
}

/** POST /campaigns/:id/members (admin). */
export interface AddMemberRequest {
  userId: string;
}

/**
 * PATCH /campaigns/:id/members/:userId (solo admin globale): `admin` = GM della campagna, `player` = giocatore.
 * Un GM non può essere declassato se è l'ultimo della campagna (409).
 */
export interface SetMemberRoleRequest {
  role: Role;
}

export type UploadKind = "map" | "token";

/** POST /uploads/map, POST /uploads/token (admin, multipart con un solo campo file). */
export interface UploadResponse {
  assetId: string;
  /** Percorso relativo all'API (in sviluppo il client lo prefissa con `/api`). */
  url: string;
  kind: UploadKind;
  mime: "image/png" | "image/jpeg" | "image/webp";
  width: number;
  height: number;
  bytes: number;
}

/**
 * GET /campaigns/:id/log (autenticato). Log di sessione (chat e tiri) in ordine cronologico.
 * Admin: log completo (`scope: "full"`, whisper altrui compresi). Giocatore membro: solo le voci
 * che poteva vedere (`scope: "visible"`). Con `?format=text` lo stesso log in testo semplice.
 * `?since=<ms>` limita alle voci da quell'istante in poi.
 */
export interface SessionLogExport {
  campaignId: string;
  exportedAt: string;
  scope: "full" | "visible";
  entries: ChatLogEntry[];
}
