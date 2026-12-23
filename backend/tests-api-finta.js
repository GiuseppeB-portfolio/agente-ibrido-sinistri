// Eventi SSE nel formato dell'API di Claude, per provare l'SDK vero senza chiamate a pagamento.
export const sse = (dati) => `event: ${dati.type}\ndata: ${JSON.stringify(dati)}\n\n`;

export const INIZIO_MESSAGGIO = sse({
  type: "message_start",
  message: { id: "msg", type: "message", role: "assistant", model: "finto", content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 1, output_tokens: 1 } },
});

export function bloccoTesto(index, pezzi, citazioni = []) {
  return [
    { type: "content_block_start", index, content_block: { type: "text", text: "" } },
    ...pezzi.map((text) => ({ type: "content_block_delta", index, delta: { type: "text_delta", text } })),
    ...citazioni.map((citation) => ({ type: "content_block_delta", index, delta: { type: "citations_delta", citation } })),
    { type: "content_block_stop", index },
  ].map(sse).join("");
}

function bloccoStrumento(index, { id, name, input }) {
  return [
    { type: "content_block_start", index, content_block: { type: "tool_use", id, name, input: {} } },
    { type: "content_block_delta", index, delta: { type: "input_json_delta", partial_json: JSON.stringify(input) } },
    { type: "content_block_stop", index },
  ].map(sse).join("");
}

/** Messaggio completo. Blocchi: { testo: ["a", "b"], citazioni? } oppure { id, name, input }. */
export function rispostaSse(blocchi, stopReason = "end_turn") {
  return INIZIO_MESSAGGIO
    + blocchi.map((b, i) => (b.testo ? bloccoTesto(i, b.testo, b.citazioni) : bloccoStrumento(i, b))).join("")
    + sse({ type: "message_delta", delta: { stop_reason: stopReason, stop_sequence: null }, usage: { output_tokens: 5 } })
    + sse({ type: "message_stop" });
}
