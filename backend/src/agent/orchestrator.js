// Ciclo ReAct con tool use di Claude: il modello ragiona, sceglie uno o più strumenti,
// osserva i risultati e decide se chiamarne altri o rispondere.
import { claude } from "../services/claudeClient.js";
import { config } from "../config.js";
import { ErroreStrumento } from "../errors.js";
import { log } from "../logger.js";
import { contenutoRisultato, testoConCitazioni } from "./citazioni.js";
import { SYSTEM_PROMPT } from "./prompts.js";
import { schemi, tools } from "../tools/definitions.js";
import { cercaDocumenti } from "../tools/ragTool.js";
import { analizzaDati } from "../tools/dataTool.js";

const HANDLERS = {
  cerca_documenti: cercaDocumenti,
  analizza_dati: analizzaDati,
};

const RISPOSTE = {
  troncata: "**Risposta incompleta:** ho raggiunto la lunghezza massima. Prova con una domanda più circoscritta.",
  rifiutata: "Non posso rispondere a questa richiesta. Se riguarda i sinistri di Penisola Assicurazioni, prova a riformularla.",
  limite: "Non sono riuscito a completare la richiesta entro il numero massimo di passaggi. Prova a riformularla in modo più specifico.",
};

const ignora = () => {};

/** Esegue uno strumento. Non solleva mai eccezioni: l'errore torna a Claude come risultato. */
async function eseguiStrumento(block, handlers) {
  const inizio = performance.now();
  let result;
  try {
    const handler = handlers[block.name];
    if (!handler) throw new ErroreStrumento(`Strumento sconosciuto: ${block.name}`);
    const input = schemi[block.name].safeParse(block.input);
    if (!input.success) {
      const problemi = input.error.issues.map((i) => `${i.path.join(".") || "input"}: ${i.message}`).join("; ");
      throw new ErroreStrumento(`Parametri non validi (${problemi}). Correggi e riprova.`);
    }
    result = await handler(input.data);
  } catch (err) {
    log.warn("strumento_fallito", { strumento: block.name, errore: err, causa: err.cause });
    // Solo gli errori previsti hanno un testo adatto a uscire dal backend
    result = { errore: err instanceof ErroreStrumento ? err.message : `Errore interno nello strumento ${block.name}.` };
  }
  log.info("strumento", { strumento: block.name, ok: !result.errore, ms: Math.round(performance.now() - inizio) });
  log.debug("strumento_input", { strumento: block.name, input: block.input });
  return result;
}

/**
 * @param {Array<{role: "user"|"assistant", content: string}>} history  conversazione precedente
 * @param {string} userMessage
 * @param {object} [opzioni]
 * @param {(evento: string, dati: object) => void} [opzioni.emetti]  avanzamento in tempo reale (vedi flusso.js)
 * @param {AbortSignal} [opzioni.segnale]  interrompe la generazione se il client se ne va
 * @returns {Promise<{reply: string, citazioni: Array<object>, charts: string[], steps: Array<object>, esito: "completata"|"troncata"|"rifiutata"|"limite"}>}
 */
export async function runAgent(history, userMessage, { client = claude, handlers = HANDLERS, emetti = ignora, segnale } = {}) {
  const messages = [...history, { role: "user", content: userMessage }];
  const steps = [];
  const charts = [];
  const fine = (esito, reply, citazioni = []) => ({ reply, citazioni, charts, steps, esito });

  for (let i = 0; i < config.maxToolIterations; i++) {
    // Il testo esce man mano; le decisioni si prendono solo sul messaggio completo, come senza streaming
    const response = await client.messages
      .stream({
        cache_control: { type: "ephemeral" },
        model: config.claudeModel,
        max_tokens: config.maxTokens,
        system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
        tools,
        messages,
      }, { signal: segnale })
      .on("text", (delta) => emetti("testo", { delta }))
      .finalMessage();
    const u = response.usage ?? {};
    log.info("token", {
      modello: config.claudeModel,
      input: u.input_tokens ?? 0,
      cacheScritta: u.cache_creation_input_tokens ?? 0,
      cacheLetta: u.cache_read_input_tokens ?? 0,
      output: u.output_tokens ?? 0,
      stopReason: response.stop_reason,
    });

    const { testo, citazioni } = testoConCitazioni(response.content);
    switch (response.stop_reason) {
      case "refusal":
        return fine("rifiutata", RISPOSTE.rifiutata);
      case "max_tokens":
      case "model_context_window_exceeded":
        // Un'eventuale richiesta di tool tagliata a metà non va eseguita; il testo parziale va dichiarato tale
        return fine("troncata", [testo, RISPOSTE.troncata].filter(Boolean).join("\n\n"), citazioni);
    }

    const toolUses = response.content.filter((b) => b.type === "tool_use");
    if (toolUses.length === 0) return fine("completata", testo, citazioni);

    // Il turno dell'assistente va rimandato così com'è (testo, eventuale ragionamento e richieste di tool)
    messages.push({ role: "assistant", content: response.content });

    // Gli strumenti chiesti nello stesso turno sono indipendenti: partono insieme.
    // Promise.all conserva l'ordine, quindi passi e grafici restano nell'ordine scelto da Claude.
    emetti("strumenti", { nomi: toolUses.map((block) => block.name) });
    const risultati = await Promise.all(toolUses.map(async (block, indice) => {
      const result = await eseguiStrumento(block, handlers);
      emetti("strumento", { indice, ok: !result.errore });
      return result;
    }));

    const toolResults = toolUses.map((block, n) => {
      const result = risultati[n];
      if (Array.isArray(result.grafici)) charts.push(...result.grafici);
      steps.push({
        tool: block.name,
        input: block.input,
        ok: !result.errore,
        ...(result.risultati && { fonti: result.risultati.map((r) => `${r.documento} - ${r.sezione}`) }),
        ...(result.errore && { errore: result.errore }),
      });
      return {
        type: "tool_result",
        tool_use_id: block.id,
        content: contenutoRisultato(result),
        ...(result.errore && { is_error: true }),
      };
    });
    // I risultati dei tool tornano a Claude in un unico messaggio "user"
    messages.push({ role: "user", content: toolResults });
  }

  return fine("limite", RISPOSTE.limite);
}
