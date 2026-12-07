import type { FastifyReply, FastifyRequest } from "fastify";
import { getSessionFromHeaders, type AuthHook } from "../auth/session.js";
import type { Db } from "../db/client.js";
import { campaignExists, isCampaignGm, isGmSomewhere } from "./store.js";

/**
 * Hook `onRequest` per le rotte `/campaigns/:id/...` riservate al GM della campagna. Il ruolo globale admin
 * NON basta: conta solo il ruolo nella campagna. 401 senza sessione, 404 se la campagna non esiste, 403 se
 * esiste ma non se ne è GM.
 */
export function requireCampaignGm(db: Db): AuthHook {
  return async function (request: FastifyRequest, reply: FastifyReply) {
    const session = await getSessionFromHeaders(request.server.auth, request.headers);
    if (!session) return reply.code(401).send({ error: "Non autenticato" });
    const campaignId = (request.params as { id?: string }).id ?? "";
    if (await isCampaignGm(db, campaignId, session.user.id)) {
      request.session = session;
      return;
    }
    if (!(await campaignExists(db, campaignId))) return reply.code(404).send({ error: "Campagna inesistente" });
    return reply.code(403).send({ error: "Permesso negato" });
  };
}

/**
 * Hook per gli oggetti che non appartengono a una campagna (caricamento di mappe e token): admin globale o GM
 * di almeno una campagna. 401 senza sessione, 403 altrimenti.
 */
export function requireGmSomewhere(db: Db): AuthHook {
  return async function (request: FastifyRequest, reply: FastifyReply) {
    const session = await getSessionFromHeaders(request.server.auth, request.headers);
    if (!session) return reply.code(401).send({ error: "Non autenticato" });
    if (session.user.role !== "admin" && !(await isGmSomewhere(db, session.user.id))) {
      return reply.code(403).send({ error: "Permesso negato" });
    }
    request.session = session;
  };
}
