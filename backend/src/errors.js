// Errori con un messaggio che si può mostrare all'utente. Tutti gli altri restano nei log.
import Anthropic from "@anthropic-ai/sdk";

/** Errore di uno strumento il cui messaggio è scritto per essere letto da Claude e dall'utente. */
export class ErroreStrumento extends Error {
  name = "ErroreStrumento";
}

/**
 * Traduce un errore in stato HTTP e messaggio. I tentativi con attesa crescente su 429, 529,
 * altri 5xx ed errori di rete li ha già fatti l'SDK (CLAUDE_MAX_RETRIES): qui si arriva quando sono finiti.
 */
export function comeRispostaHttp(err) {
  if (err instanceof Anthropic.APIConnectionError) {
    return { status: 503, error: "Il servizio di intelligenza artificiale non è raggiungibile. Controlla la connessione e riprova." };
  }
  if (err instanceof Anthropic.APIError) {
    if (err.status === 429) {
      return { status: 503, error: "È stato raggiunto il limite di richieste al servizio di intelligenza artificiale. Riprova tra un minuto." };
    }
    if (err.status >= 500) {
      return { status: 503, error: "Il servizio di intelligenza artificiale è sovraccarico. Riprova tra qualche istante." };
    }
    if (err.status === 401 || err.status === 403) {
      return { status: 500, error: "Il servizio non è configurato correttamente: verifica la chiave API sul server." };
    }
  }
  return { status: 500, error: "Errore interno durante l'elaborazione della richiesta." };
}
