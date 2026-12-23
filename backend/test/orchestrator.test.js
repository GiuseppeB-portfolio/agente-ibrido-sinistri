import assert from "node:assert/strict";
import { test } from "node:test";
import { runAgent } from "../src/agent/orchestrator.js";
import { ErroreStrumento } from "../src/errors.js";

/** Finto client: restituisce in ordine le risposte e conserva i messaggi ricevuti. */
function finto(...risposte) {
  const ricevuti = [];
  return {
    ricevuti,
    messages: {
      stream: ({ messages }) => {
        ricevuti.push(structuredClone(messages));
        const risposta = risposte.length > 1 ? risposte.shift() : risposte[0];
        return {
          on(_evento, ascolta) {
            for (const b of risposta.content) if (b.type === "text") ascolta(b.text);
            return this;
          },
          finalMessage: async () => risposta,
        };
      },
    },
  };
}
const testo = (text, stop_reason = "end_turn") => ({ stop_reason, content: [{ type: "text", text }] });
const chiede = (...usi) => ({
  stop_reason: "tool_use",
  content: usi.map(([name, input], i) => ({ type: "tool_use", id: `id${i}`, name, input })),
});
const DOC = ["cerca_documenti", { query: "franchigia Kasko" }];
const DATI = ["analizza_dati", { domanda: "Quanti sinistri Kasko?", grafico: false }];
const attendi = (ms) => new Promise((r) => setTimeout(r, ms));

test("risposta diretta, senza strumenti", async () => {
  const r = await runAgent([], "ciao", { client: finto(testo("Ciao!")) });
  assert.deepEqual(r, { reply: "Ciao!", citazioni: [], charts: [], steps: [], esito: "completata" });
});

test("strumenti dello stesso turno in parallelo, con i risultati nell'ordine richiesto", async () => {
  const eventi = [];
  const handlers = {
    cerca_documenti: async () => { eventi.push("doc:inizio"); await attendi(40); eventi.push("doc:fine"); return { risultati: [{ documento: "manuale.md", sezione: "2.6 Kasko", paragrafi: ["500 euro"] }] }; },
    analizza_dati: async () => { eventi.push("dati:inizio"); await attendi(5); eventi.push("dati:fine"); return { sintesi: "1.278", grafici: ["/charts/a.png"] }; },
  };
  const client = finto(chiede(DOC, DATI), testo("Fatto"));
  const r = await runAgent([], "domanda", { client, handlers });
  assert.deepEqual(eventi, ["doc:inizio", "dati:inizio", "dati:fine", "doc:fine"]);
  assert.deepEqual(r.steps.map((s) => s.tool), ["cerca_documenti", "analizza_dati"]);
  assert.deepEqual(client.ricevuti[1].at(-1).content.map((c) => c.tool_use_id), ["id0", "id1"]);
  assert.deepEqual(r.charts, ["/charts/a.png"]);
});

test("uno strumento che fallisce non blocca l'altro", async () => {
  const handlers = {
    cerca_documenti: async () => { throw new ErroreStrumento("messaggio previsto"); },
    analizza_dati: async () => ({ sintesi: "ok", grafici: [] }),
  };
  const client = finto(chiede(DOC, DATI), testo("Fatto"));
  const r = await runAgent([], "domanda", { client, handlers });
  assert.deepEqual(r.steps.map((s) => s.ok), [false, true]);
  assert.equal(r.steps[0].errore, "messaggio previsto");
  assert.equal(client.ricevuti[1].at(-1).content[0].is_error, true);
});

test("un errore imprevisto non espone il dettaglio", async () => {
  const handlers = { cerca_documenti: async () => { throw new Error("C:\\segreto sk-123"); } };
  const client = finto(chiede(DOC), testo("Fatto"));
  const r = await runAgent([], "domanda", { client, handlers });
  assert.doesNotMatch(JSON.stringify([r, client.ricevuti]), /segreto|sk-123/);
});

test("parametri non validi: lo strumento non parte e Claude riceve il motivo", async () => {
  let chiamato = false;
  const handlers = { analizza_dati: async () => { chiamato = true; return {}; } };
  const client = finto(chiede(["analizza_dati", { domanda: "x", grafico: "sì" }]), testo("Fatto"));
  const r = await runAgent([], "domanda", { client, handlers });
  assert.equal(chiamato, false);
  assert.match(r.steps[0].errore, /domanda.*grafico/s);
});

test("strumento inesistente", async () => {
  const r = await runAgent([], "domanda", { client: finto(chiede(["cancella_tutto", {}]), testo("Fatto")) });
  assert.match(r.steps[0].errore, /sconosciuto/);
});

test("max_tokens: il testo parziale è dichiarato incompleto", async () => {
  const r = await runAgent([], "domanda", { client: finto(testo("Il totale è", "max_tokens")) });
  assert.equal(r.esito, "troncata");
  assert.match(r.reply, /^Il totale è\n\n\*\*Risposta incompleta/);
});

test("max_tokens durante una richiesta di strumento: non viene eseguita", async () => {
  let chiamato = false;
  const client = finto({ ...chiede(DATI), stop_reason: "max_tokens" });
  const r = await runAgent([], "domanda", { client, handlers: { analizza_dati: async () => { chiamato = true; } } });
  assert.equal(r.esito, "troncata");
  assert.equal(chiamato, false);
});

test("refusal", async () => {
  const r = await runAgent([], "domanda", { client: finto({ stop_reason: "refusal", content: [] }) });
  assert.equal(r.esito, "rifiutata");
  assert.ok(r.reply.length > 0);
});

test("limite di passaggi", async () => {
  const handlers = { cerca_documenti: async () => ({ risultati: [] }) };
  const r = await runAgent([], "domanda", { client: finto(chiede(DOC)), handlers });
  assert.equal(r.esito, "limite");
});

test("documenti: blocchi search_result citabili, citazioni nella risposta", async () => {
  const handlers = { cerca_documenti: async () => ({ risultati: [{ documento: "manuale.md", sezione: "2.6 Kasko", paragrafi: ["Cosa copre.", "500 euro"] }] }) };
  const citazione = { type: "search_result_location", source: "manuale.md", title: "2.6 Kasko", cited_text: "500 euro", search_result_index: 0, start_block_index: 1, end_block_index: 2 };
  const client = finto(chiede(DOC), { stop_reason: "end_turn", content: [{ type: "text", text: "La franchigia è " }, { type: "text", text: "500 euro", citations: [citazione] }, { type: "text", text: "." }] });
  const r = await runAgent([], "domanda", { client, handlers });
  assert.deepEqual(client.ricevuti[1].at(-1).content[0].content, [{
    type: "search_result", source: "manuale.md", title: "2.6 Kasko", citations: { enabled: true },
    content: [{ type: "text", text: "Cosa copre." }, { type: "text", text: "500 euro" }],
  }]);
  assert.equal(r.reply, "La franchigia è 500 euro[^1].");
  assert.deepEqual(r.citazioni, [{ documento: "manuale.md", sezione: "2.6 Kasko", testo: "500 euro" }]);
  assert.deepEqual(r.steps[0].fonti, ["manuale.md - 2.6 Kasko"]);
});

test("avanzamento: testo, inizio e fine degli strumenti nell'ordine in cui accadono", async () => {
  const eventi = [];
  const handlers = {
    cerca_documenti: async () => { await attendi(30); throw new ErroreStrumento("giù"); },
    analizza_dati: async () => ({ sintesi: "ok", grafici: [] }),
  };
  const richiesta = chiede(DOC, DATI);
  richiesta.content.unshift({ type: "text", text: "Controllo." });
  const r = await runAgent([], "domanda", { client: finto(richiesta, testo("Fatto")), handlers, emetti: (evento, dati) => eventi.push([evento, dati]) });
  assert.deepEqual(eventi, [
    ["testo", { delta: "Controllo." }],
    ["strumenti", { nomi: ["cerca_documenti", "analizza_dati"] }],
    ["strumento", { indice: 1, ok: true }],
    ["strumento", { indice: 0, ok: false }],
    ["testo", { delta: "Fatto" }],
  ]);
  assert.equal(r.reply, "Fatto"); // il testo che precede gli strumenti non entra nella risposta
});
