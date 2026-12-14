// Memoria conversazionale lato server, per sessione. In memoria: si azzera al riavvio,
// sufficiente per il progetto. In produzione andrebbe su Redis o un database.
import { config } from "./config.js";

const sessions = new Map();

export function getHistory(sessionId) {
  return sessions.get(sessionId) ?? [];
}

export function appendTurn(sessionId, userMessage, assistantReply) {
  const history = [...getHistory(sessionId),
    { role: "user", content: userMessage },
    { role: "assistant", content: assistantReply }];
  sessions.set(sessionId, history.slice(-config.maxHistoryMessages));
}

export function resetSession(sessionId) {
  sessions.delete(sessionId);
}
