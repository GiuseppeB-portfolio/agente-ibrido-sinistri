import { config } from "../config.js";
import { ErroreStrumento } from "../errors.js";
import { idRichiesta } from "../logger.js";

/** Delega l'analisi al microservizio Python (data_agent) via HTTP. */
export async function analizzaDati({ domanda, grafico }) {
  let res;
  try {
    res = await fetch(`${config.dataAgentUrl}/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Request-ID": idRichiesta() ?? "" },
      body: JSON.stringify({ question: domanda, chart: grafico }),
      signal: AbortSignal.timeout(config.dataAgentTimeoutMs),
    });
  } catch (err) {
    throw new ErroreStrumento(
      err.name === "TimeoutError"
        ? "L'analisi ha superato il tempo massimo. Semplifica la richiesta."
        : "Il servizio di analisi dati non è raggiungibile.",
      { cause: err }
    );
  }
  const corpo = await res.json().catch(() => ({}));
  if (!res.ok) {
    // "detail" è un testo scritto per questo uso; per gli errori di validazione FastAPI invia una lista
    const dettaglio = typeof corpo.detail === "string" ? corpo.detail : "Richiesta di analisi non valida.";
    throw new ErroreStrumento(dettaglio);
  }
  return {
    sintesi: corpo.summary,
    grafici: (corpo.charts || []).map((name) => `/charts/${name}`),
  };
}
