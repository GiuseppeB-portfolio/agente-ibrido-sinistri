import { config } from "../config.js";

/** Delega l'analisi al microservizio Python (data_agent) via HTTP. */
export async function analizzaDati({ domanda, grafico }) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), config.dataAgentTimeoutMs);
  try {
    const res = await fetch(`${config.dataAgentUrl}/analyze`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ question: domanda, chart: Boolean(grafico) }),
      signal: controller.signal,
    });
    if (!res.ok) {
      const detail = await res.text();
      return { errore: `Il data agent ha risposto con errore ${res.status}: ${detail.slice(0, 500)}` };
    }
    const data = await res.json();
    return {
      sintesi: data.summary,
      grafici: (data.charts || []).map((name) => `/charts/${name}`),
    };
  } catch (err) {
    const msg = err.name === "AbortError" ? "timeout dell'analisi" : err.message;
    return { errore: `Data agent non raggiungibile (${msg}). È avviato sulla porta corretta?` };
  } finally {
    clearTimeout(timer);
  }
}
