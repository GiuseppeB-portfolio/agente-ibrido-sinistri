// Streaming dall'API di Claude al client: SDK vero, API finta.
import assert from "node:assert/strict";
import { once } from "node:events";
import http from "node:http";
import { after, mock, test } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { runAgent } from "../src/agent/orchestrator.js";
import { creaApp } from "../src/app.js";
import { config } from "../src/config.js";
import { preriscalda } from "../src/preriscaldamento.js";
import { INIZIO_MESSAGGIO, bloccoTesto, rispostaSse, sse } from "../tests-api-finta.js";

const aperti = [];
after(() => aperti.forEach((s) => { s.closeAllConnections(); s.close(); }));

async function ascolta(gestore) {
  const server = http.createServer(gestore).listen(0, "127.0.0.1");
  aperti.push(server);
  await once(server, "listening");
  return `http://127.0.0.1:${server.address().port}`;
}

/** Backend collegato a un'API finta: turni[n](res, corpo) risponde alla chiamata n. */
async function backend(turni, handlers) {
  const richieste = [];
  const baseURL = await ascolta(async (req, res) => {
    let corpo = "";
    for await (const pezzo of req) corpo += pezzo;
    richieste.push(JSON.parse(corpo));
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    await turni[richieste.length - 1](res);
  });
  const client = new Anthropic({ apiKey: "x", baseURL, maxRetries: 0 });
  const url = await ascolta(creaApp({ agente: (h, m, opzioni) => runAgent(h, m, { ...opzioni, client, handlers }), leggiVersione: async () => ({ documenti: "d", dati: "x" }) }));
  return { url, richieste };
}

const chiedi = (url, corpo, opzioni) => fetch(`${url}/api/chat`, {
  method: "POST", headers: { "Content-Type": "application/json", Accept: "text/event-stream" }, body: JSON.stringify(corpo), ...opzioni,
});
const eventi = (testo) => [...testo.matchAll(/^event: (.+)\ndata: (.+)$/gm)].map(([, evento, dati]) => ({ evento, dati: JSON.parse(dati) }));

test("domanda sui documenti: avanzamento, testo a pezzi e risposta definitiva con le citazioni", async () => {
  const citazione = { type: "search_result_location", source: "m.md", title: "2.6 Kasko", cited_text: "500 euro", search_result_index: 0, start_block_index: 0, end_block_index: 1 };
  const { url, richieste } = await backend([
    (res) => res.end(rispostaSse([{ testo: ["Controllo."] }, { id: "t1", name: "cerca_documenti", input: { query: "franchigia Kasko" } }], "tool_use")),
    (res) => res.end(rispostaSse([{ testo: ["La franchigia", " è "] }, { testo: ["500 euro"], citazioni: [citazione] }, { testo: ["."] }])),
  ], { cerca_documenti: async () => ({ risultati: [{ documento: "m.md", sezione: "2.6 Kasko", paragrafi: ["500 euro"] }] }) });

  const res = await chiedi(url, { message: "franchigia kasko in streaming?" });
  assert.match(res.headers.get("content-type"), /^text\/event-stream/);
  const ricevuti = eventi(await res.text());
  assert.deepEqual(ricevuti.map((e) => e.evento), ["testo", "strumenti", "strumento", "testo", "testo", "testo", "testo", "fine"]);
  const { dati } = ricevuti.at(-1);
  assert.equal(dati.reply, "La franchigia è 500 euro[^1].");
  assert.equal(dati.citazioni[0].testo, "500 euro");
  assert.match(dati.sessionId, /^[0-9a-f-]{36}$/);
  assert.equal(dati.esito, undefined);
  // Il turno ricomposto dallo streaming torna a Claude completo
  assert.deepEqual(richieste[1].messages[1].content.map((b) => b.type), ["text", "tool_use"]);
  assert.deepEqual(richieste[1].messages[1].content[1].input, { query: "franchigia Kasko" });

  // Domanda ripetuta: un solo evento, senza altre chiamate a Claude
  const ripetuta = eventi(await (await chiedi(url, { message: "Franchigia kasko in streaming?" })).text());
  assert.deepEqual(ripetuta.map((e) => e.evento), ["fine"]);
  assert.ok(ripetuta[0].dati.dallaCache);
  assert.equal(richieste.length, 2);
});

test("il testo arriva mentre Claude sta ancora scrivendo", async () => {
  let prosegui;
  const via = new Promise((r) => { prosegui = r; });
  const { url } = await backend([async (res) => {
    res.write(INIZIO_MESSAGGIO + bloccoTesto(0, ["Prima parte"]));
    await via; // l'API resta in attesa finché il client non ha letto la prima parte
    res.end(rispostaSse([{ testo: ["x"] }]).slice(INIZIO_MESSAGGIO.length).replaceAll('"index":0', '"index":1'));
  }]);
  const lettore = (await chiedi(url, { message: "ciao" })).body.getReader();
  const { value } = await lettore.read();
  assert.match(new TextDecoder().decode(value), /Prima parte/);
  prosegui();
  while (!(await lettore.read()).done);
});

for (const [nome, rompi] of [
  ["sovraccarico", (res) => res.end(sse({ type: "error", error: { type: "overloaded_error", message: "dettaglio" } }))],
  ["connessione caduta", (res) => setTimeout(() => res.destroy(), 20)],
]) {
  test(`${nome} a risposta iniziata: evento di errore leggibile, nessuna risposta definitiva`, async () => {
    const { url } = await backend([(res) => { res.write(INIZIO_MESSAGGIO + bloccoTesto(0, ["Il totale è"])); rompi(res); }]);
    const res = await chiedi(url, { message: "ciao" });
    const { evento, dati } = eventi(await res.text()).at(-1);
    assert.equal(evento, "errore");
    assert.match(dati.error, /servizio di intelligenza artificiale/);
    assert.equal(dati.requestId, res.headers.get("x-request-id"));
  });
}

test("sessione scaduta e input non valido: normali errori HTTP anche per chi chiede lo streaming", async () => {
  const { url } = await backend([]);
  for (const [corpo, stato] of [[{ message: "ciao", sessionId: "sconosciuta" }, 410], [{ message: "" }, 400]]) {
    const res = await chiedi(url, corpo);
    assert.equal(res.status, stato);
    assert.ok((await res.json()).error);
  }
});

test("se il client chiude la pagina la generazione si interrompe", { timeout: 5000 }, async () => {
  let interrotta;
  const attesa = new Promise((r) => { interrotta = r; });
  const { url } = await backend([(res) => { res.on("close", interrotta); res.write(INIZIO_MESSAGGIO + bloccoTesto(0, ["Inizio"])); }]);
  const pagina = new AbortController();
  const res = await chiedi(url, { message: "ciao" }, { signal: pagina.signal });
  await res.body.getReader().read();
  pagina.abort();
  await attesa;
});

test("preriscaldamento: prova i modelli locali, non chiama Voyage e un errore non ferma l'avvio", async (t) => {
  const incorpora = mock.fn(async () => { throw new Error("modello assente"); });
  const valuta = mock.fn(async () => [1]);
  await preriscalda({ incorpora, valuta });
  assert.equal(incorpora.mock.callCount(), 1);
  assert.equal(valuta.mock.callCount(), 1);
  const provider = config.embeddingProvider;
  t.after(() => { config.embeddingProvider = provider; });
  config.embeddingProvider = "voyage";
  await preriscalda({ incorpora, valuta });
  assert.equal(incorpora.mock.callCount(), 1);
});
