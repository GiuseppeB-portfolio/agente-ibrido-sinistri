// Errori con un messaggio che si può mostrare all'utente. Tutti gli altri restano nei log.
import Anthropic from "@anthropic-ai/sdk";

/** Errore di uno strumento il cui messaggio è scritto per essere letto da Claude e dall'utente. */
export class ErroreStrumento extends Error {
  name = "ErroreStrumento";
}

// A flusso già iniziato lo stato HTTP è 200: l'errore arriva come evento, con il solo tipo
const STATO_PER_TIPO = { rate_limit_error: 429, api_error: 500, overloaded_error: 529 };

/**
 * Traduce un errore in stato HTTP e messaggio. I tentativi con attesa crescente su 429, 529,
 * altri 5xx ed errori di rete li ha già fatti l'SDK (CLAUDE_MAX_RETRIES): qui si arriva quando sono finiti.
 * A risposta già iniziata l'SDK non riprova.
 */
export function comeRispostaHttp(err) {
  // Un AnthropicError che non è un APIError indica un flusso interrotto a metà
  if (err instanceof Anthropic.APIConnectionError || (err instanceof Anthropic.AnthropicError && !(err instanceof Anthropic.APIError))) {
    return { status: 503, error: "Il servizio di intelligenza artificiale non è raggiungibile. Controlla la connessione e riprova." };
  }
  if (err instanceof Anthropic.APIError) {
    const stato = err.status ?? STATO_PER_TIPO[err.type];
    if (stato === 429) {
      return { status: 503, error: "È stato raggiunto il limite di richieste al servizio di intelligenza artificiale. Riprova tra un minuto." };
    }
    if (stato >= 500) {
      return { status: 503, error: "Il servizio di intelligenza artificiale è sovraccarico. Riprova tra qualche istante." };
    }
    if (stato === 401 || stato === 403) {
      return { status: 500, error: "Il servizio non è configurato correttamente: verifica la chiave API sul server." };
    }
  }
  return { status: 500, error: "Errore interno durante l'elaborazione della richiesta." };
}
