// Memoria conversazionale lato server, per sessione. In memoria: si azzera al riavvio,
// sufficiente per il progetto. In produzione andrebbe su Redis o un database.
import { randomUUID } from "node:crypto";
import { config } from "./config.js";
import { MappaConScadenza } from "./scadenze.js";

const sessions = new MappaConScadenza(config.sessionTtlMs);

/** L'ID nasce qui e non nel client: è casuale e non può essere scelto da chi chiama. */
export function creaSessione() {
  const sessionId = randomUUID();
  sessions.set(sessionId, []);
  return sessionId;
}

/** Cronologia della sessione, o undefined se non esiste o è scaduta. La lettura rinnova la scadenza. */
export function getHistory(sessionId) {
  const history = sessions.get(sessionId);
  if (history) sessions.set(sessionId, history);
  return history;
}

export function appendTurn(sessionId, userMessage, assistantReply) {
  const history = getHistory(sessionId);
  if (!history) return; // conversazione chiusa mentre la risposta era in corso
  sessions.set(sessionId, [...history,
    { role: "user", content: userMessage },
    { role: "assistant", content: assistantReply }].slice(-config.maxHistoryMessages));
}

export function resetSession(sessionId) {
  sessions.delete(sessionId);
}

export const pulisciSessioni = () => sessions.pulisci();
