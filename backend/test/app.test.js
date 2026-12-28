import assert from "node:assert/strict";
import http from "node:http";
import { after, test } from "node:test";
import Anthropic from "@anthropic-ai/sdk";
import { creaApp } from "../src/app.js";
import { conRichiesta } from "../src/logger.js";
import { runAgent } from "../src/agent/orchestrator.js";
import { rispostaSse } from "../tests-api-finta.js";

const senzaVersione = { leggiVersione: async () => undefined }; // la cache qui non serve
const aperti = [];
after(() => aperti.forEach((s) => s.close()));

async function ascolta(gestore) {
  const server = http.createServer(gestore).listen(0, "127.0.0.1");
  aperti.push(server);
  await new Promise((r) => server.once("listening", r));
  return `http://127.0.0.1:${server.address().port}`;
}
async function chat(agente, body = { message: "ciao" }) {
  const url = await ascolta(creaApp({ agente, ...senzaVersione }));
  const res = await fetch(`${url}/api/chat`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: typeof body === "string" ? body : JSON.stringify(body),
  });
  return { res, corpo: await res.json() };
}
const risposta = (reply, esito = "completata") => ({ reply, charts: [], steps: [], esito });

test("risposta e ID della richiesta", async () => {
  const { res, corpo } = await chat(async () => risposta("ok"));
  assert.equal(res.status, 200);
  assert.match(res.headers.get("x-request-id"), /^[0-9a-f-]{36}$/);
  const { sessionId, ...resto } = corpo;
  assert.match(sessionId, /^[0-9a-f-]{36}$/);
  assert.deepEqual(resto, { reply: "ok", charts: [], steps: [] });
});

test("input non validi", async () => {
  const agente = async () => assert.fail("l'agente non deve partire");
  for (const body of [{}, { message: "  " }, { message: "ciao", sessionId: 5 }, { message: "x".repeat(4001) }, "{non json"]) {
    assert.equal((await chat(agente, body)).res.status, 400);
  }
});

test("errore interno: messaggio generico con il codice della richiesta", async () => {
  const { res, corpo } = await chat(async () => { throw new Error("C:\\segreto"); });
  assert.equal(res.status, 500);
  assert.doesNotMatch(corpo.error, /segreto/);
  assert.equal(corpo.requestId, res.headers.get("x-request-id"));
});

test("una richiesta rifiutata non resta nella cronologia", async () => {
  const cronologie = [];
  const esiti = ["completata", "rifiutata", "completata"];
  const url = await ascolta(creaApp({ agente: async (h) => { cronologie.push(h.length); return risposta("r", esiti.shift()); }, ...senzaVersione }));
  let sessionId;
  for (const message of ["a", "b", "c"]) {
    const res = await fetch(`${url}/api/chat`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message, sessionId }) });
    ({ sessionId } = await res.json());
  }
  assert.deepEqual(cronologie, [0, 2, 2]);
});

/** Agente vero con il client Anthropic vero, collegato a un finto server dell'API. */
async function conApiFinta(stati, maxRetries) {
  let chiamate = 0;
  const baseURL = await ascolta((req, res) => {
    req.resume();
    const stato = stati[Math.min(chiamate++, stati.length - 1)];
    if (stato === 200) return res.writeHead(200, { "Content-Type": "text/event-stream" }).end(rispostaSse([{ testo: ["Ecco", "mi"] }]));
    res.writeHead(stato, { "Content-Type": "application/json", "retry-after-ms": "1" });
    res.end(JSON.stringify({ type: "error", error: { type: "overloaded_error", message: "dettaglio dell'API" } }));
  });
  const client = new Anthropic({ apiKey: "x", baseURL, maxRetries });
  const esito = await chat((h, m) => runAgent(h, m, { client }));
  return { ...esito, chiamate };
}

test("529 e 429 temporanei: l'SDK riprova e la risposta arriva", async () => {
  const { corpo, chiamate } = await conApiFinta([529, 429, 200], 4);
  assert.equal(corpo.reply, "Eccomi");
  assert.equal(chiamate, 3);
});

test("529 persistente: 503 con un messaggio chiaro, non un 500 generico", async () => {
  const { res, corpo, chiamate } = await conApiFinta([529], 2);
  assert.equal(res.status, 503);
  assert.match(corpo.error, /sovraccarico/);
  assert.doesNotMatch(corpo.error, /dettaglio/);
  assert.equal(chiamate, 3);
});

test("chiave API errata: nessun nuovo tentativo", async () => {
  const { res, corpo, chiamate } = await conApiFinta([401], 4);
  assert.equal(res.status, 500);
  assert.match(corpo.error, /chiave API/);
  assert.equal(chiamate, 1);
});

test("il data agent riceve l'ID della richiesta e i suoi errori sono leggibili", async () => {
  const { config } = await import("../src/config.js");
  const { analizzaDati } = await import("../src/tools/dataTool.js");
  let ricevuto;
  config.dataAgentUrl = await ascolta((req, res) => {
    ricevuto = req.headers["x-request-id"];
    res.writeHead(422, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ detail: "Semplifica la richiesta." }));
  });
  await assert.rejects(
    conRichiesta("id-di-prova", () => analizzaDati({ domanda: "Quanti?", grafico: false })),
    { name: "ErroreStrumento", message: "Semplifica la richiesta." }
  );
  assert.equal(ricevuto, "id-di-prova");
});
