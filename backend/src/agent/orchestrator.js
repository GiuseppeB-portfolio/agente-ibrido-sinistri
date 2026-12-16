// Ciclo ReAct con tool use di Claude: il modello ragiona, sceglie uno o più strumenti,
// osserva i risultati e decide se chiamarne altri o rispondere.
import { claude } from "../services/claudeClient.js";
import { config } from "../config.js";
import { SYSTEM_PROMPT } from "./prompts.js";
import { tools } from "../tools/definitions.js";
import { cercaDocumenti } from "../tools/ragTool.js";
import { analizzaDati } from "../tools/dataTool.js";

const handlers = {
  cerca_documenti: cercaDocumenti,
  analizza_dati: analizzaDati,
};

const textOf = (content) =>
  content.filter((b) => b.type === "text").map((b) => b.text).join("\n").trim();

/**
 * @param {Array<{role: "user"|"assistant", content: string}>} history  conversazione precedente
 * @param {string} userMessage
 * @returns {Promise<{reply: string, charts: string[], steps: Array<object>}>}
 */
export async function runAgent(history, userMessage) {
  const messages = [...history, { role: "user", content: userMessage }];
  const steps = [];
  const charts = [];

  for (let i = 0; i < config.maxToolIterations; i++) {
    const response = await claude.messages.create({
      cache_control: { type: "ephemeral" },
      model: config.claudeModel,
      max_tokens: config.maxTokens,
      system: [{ type: "text", text: SYSTEM_PROMPT, cache_control: { type: "ephemeral" } }],
      tools,
      messages,
    });
    const u = response.usage ?? {};
    console.log(
      `[token] orchestratore | input ${u.input_tokens ?? 0} | cache scritta ${u.cache_creation_input_tokens ?? 0} | cache letta ${u.cache_read_input_tokens ?? 0} | output ${u.output_tokens ?? 0}`
    );



    const toolUses = response.content.filter((b) => b.type === "tool_use");
    if (response.stop_reason !== "tool_use" || toolUses.length === 0) {
      return { reply: textOf(response.content), charts, steps };
    }

    // Il turno dell'assistente va rimandato così com'è (testo, eventuale ragionamento e richieste di tool)
    messages.push({ role: "assistant", content: response.content });

    const results = [];
    for (const block of toolUses) {
      let result;
      try {
        const handler = handlers[block.name];
        result = handler ? await handler(block.input ?? {}) : { errore: `Strumento sconosciuto: ${block.name}` };
      } catch (err) {
        result = { errore: `Errore nello strumento ${block.name}: ${err.message}` };
      }

      if (Array.isArray(result?.grafici)) charts.push(...result.grafici);
      steps.push({
        tool: block.name,
        input: block.input,
        ok: !result?.errore,
        ...(result?.risultati && { fonti: result.risultati.map((r) => r.fonte) }),
        ...(result?.errore && { errore: result.errore }),
      });

      results.push({
        type: "tool_result",
        tool_use_id: block.id,
        content: JSON.stringify(result),
        ...(result?.errore && { is_error: true }),
      });
    }
    // I risultati dei tool tornano a Claude in un unico messaggio "user"
    messages.push({ role: "user", content: results });
  }

  return {
    reply: "Non sono riuscito a completare la richiesta entro il numero massimo di passaggi. Prova a riformularla in modo più specifico.",
    charts,
    steps,
  };
}
