// Sessioni, scadenze e cache delle risposte.
import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, beforeEach, mock, test } from "node:test";
import { creaApp } from "../src/app.js";
import { config } from "../src/config.js";
import { leggiRisposta, pulisciRisposte, salvaRisposta } from "../src/cacheRisposte.js";
import { MappaConScadenza } from "../src/scadenze.js";
import { versioneContenuti } from "../src/versioni.js";
import { appendTurn, creaSessione, getHistory, pulisciSessioni, resetSession } from "../src/sessions.js";

const MINUTO = 60_000;
config.chartsDir = fs.mkdtempSync(path.join(os.tmpdir(), "grafici-"));
mock.timers.enable({ apis: ["Date"], now: Date.now() });

const chiamate = [];
let prossima;
let versione = { documenti: "d1", dati: "x1" };
let durante = () => {}; // cosa succede mentre l'agente sta rispondendo
const agente = async (h, m) => {
  chiamate.push({ cronologia: h.length, m, testi: h.map((t) => t.content) });
  await durante();
  return prossima;
};
const server = creaApp({ agente, leggiVersione: async () => versione }).listen(0, "127.0.0.1");
await new Promise((r) => server.once("listening", r));
after(() => { server.close(); fs.rmSync(config.chartsDir, { recursive: true }); });

const risposta = (extra = {}) => ({ esito: "completata", reply: "r[^1]", citazioni: [{ testo: "t" }], charts: [], steps: [{ tool: "analizza_dati", ok: true }], ...extra });
beforeEach(() => { chiamate.length = 0; prossima = risposta(); durante = () => {}; versione = { documenti: "d1", dati: "x1" }; });

async function chiedi(message, sessionId) {
  const res = await fetch(`http://127.0.0.1:${server.address().port}/api/chat`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message, sessionId }),
  });
  return { stato: res.status, ...(await res.json()) };
}

test("le voci scadono, la pulizia le conta e libera la memoria", () => {
  const mappa = new MappaConScadenza(1000);
  mappa.set("a", 1);
  mock.timers.tick(600);
  mappa.set("b", 2);
  mock.timers.tick(400);
  assert.equal(mappa.get("a"), undefined);
  assert.equal(mappa.get("b"), 2);
  assert.equal(mappa.pulisci(), 1);
  assert.equal(mappa.pulisci(), 0);
});

test("durate predefinite: sessioni 2 ore, cache 12 ore", () => {
  assert.equal(config.sessionTtlMs, 120 * MINUTO);
  assert.equal(config.responseCacheTtlMs, 12 * 60 * MINUTO);
});

test("l'uso rinnova la sessione, 2 ore di inattività la chiudono", () => {
  const id = creaSessione();
  mock.timers.tick(119 * MINUTO);
  assert.deepEqual(getHistory(id), []);
  mock.timers.tick(119 * MINUTO);
  assert.deepEqual(getHistory(id), []);
  mock.timers.tick(120 * MINUTO);
  assert.equal(getHistory(id), undefined);
  assert.ok(pulisciSessioni() >= 1);
});

test("una risposta in ritardo non riapre una conversazione chiusa", () => {
  const id = creaSessione();
  resetSession(id);
  appendTurn(id, "d", "r");
  assert.equal(getHistory(id), undefined);
});

test("il server crea l'ID alla prima domanda e poi lo mantiene", async () => {
  const prima = await chiedi("sessione uno");
  assert.match(prima.sessionId, /^[0-9a-f-]{36}$/);
  const seconda = await chiedi("e poi?", prima.sessionId);
  assert.equal(seconda.sessionId, prima.sessionId);
  assert.deepEqual(chiamate.map((c) => c.cronologia), [0, 2]);
});

test("ID sconosciuto o scaduto: 410 senza chiamare l'agente", async () => {
  assert.equal((await chiedi("ciao", "scelto-dal-client")).stato, 410);
  const { sessionId } = await chiedi("sessione che scade");
  chiamate.length = 0;
  mock.timers.tick(120 * MINUTO);
  const { stato, error } = await chiedi("e per la Kasko?", sessionId);
  assert.equal(stato, 410);
  assert.match(error, /nuova conversazione/);
  assert.equal(chiamate.length, 0);
});

test("domanda ripetuta: arriva dalla cache, anche con maiuscole e spazi diversi", async () => {
  const prima = await chiedi("Quanti sinistri Kasko?");
  assert.equal(prima.dallaCache, undefined);
  const seconda = await chiedi("  quanti   sinistri KASKO? ");
  assert.equal(chiamate.length, 1);
  assert.equal(seconda.reply, prima.reply);
  assert.ok(Date.parse(seconda.dallaCache));
  assert.equal(seconda.esito, undefined);
  assert.notEqual(seconda.sessionId, prima.sessionId);
  assert.deepEqual(seconda.citazioni, [{ testo: "t" }]);
  // La risposta dalla cache entra nella cronologia: la domanda successiva ha il contesto
  await chiedi("e per il 2025?", seconda.sessionId);
  assert.equal(chiamate.at(-1).cronologia, 2);
  assert.equal(chiamate.at(-1).testi[1], "r"); // senza i richiami alle citazioni
});

test("domande simili ma diverse non condividono la risposta", async () => {
  await chiedi("Franchigia eventi atmosferici Auto");
  await chiedi("Franchigia eventi atmosferici Casa");
  assert.equal(chiamate.length, 2);
});

test("la cache non vale a conversazione iniziata", async () => {
  const { sessionId } = await chiedi("domanda da ripetere");
  const ripetuta = await chiedi("domanda da ripetere", sessionId);
  assert.equal(ripetuta.dallaCache, undefined);
  assert.equal(chiamate.length, 2);
});

test("dopo 12 ore la risposta si ricalcola, anche se è stata riletta", async () => {
  await chiedi("domanda che scade");
  mock.timers.tick((12 * 60 - 1) * MINUTO);
  assert.ok((await chiedi("domanda che scade")).dallaCache);
  mock.timers.tick(MINUTO);
  assert.equal((await chiedi("domanda che scade")).dallaCache, undefined);
  assert.equal(chiamate.length, 2);
  mock.timers.tick(12 * 60 * MINUTO);
  assert.ok(pulisciRisposte() >= 1);
});

test("non si salvano risposte incomplete, con errori o senza strumenti", () => {
  const casi = [
    { esito: "troncata" }, { esito: "rifiutata" }, { esito: "limite" }, { steps: [] },
    { steps: [{ tool: "analizza_dati", ok: false }, { tool: "analizza_dati", ok: true }] },
  ];
  leggiRisposta("caso", versione); // come in app.js: prima si legge, poi si salva
  salvaRisposta("controllo", risposta(), versione);
  assert.ok(leggiRisposta("controllo", versione));
  for (const caso of casi) {
    salvaRisposta("caso", risposta(caso), versione);
    assert.equal(leggiRisposta("caso", versione), undefined, JSON.stringify(caso));
  }
});

test("se il grafico è stato eliminato la risposta si ricalcola", async () => {
  const file = path.join(config.chartsDir, "chart_a.png");
  fs.writeFileSync(file, "x");
  prossima = risposta({ charts: ["/charts/chart_a.png"] });
  await chiedi("domanda con grafico");
  assert.deepEqual((await chiedi("domanda con grafico")).charts, ["/charts/chart_a.png"]);
  assert.equal(chiamate.length, 1);
  fs.rmSync(file);
  assert.equal((await chiedi("domanda con grafico")).dallaCache, undefined);
  assert.equal(chiamate.length, 2);
});

for (const [cosa, nuova] of [["documenti", { documenti: "d2" }], ["dati", { dati: "x2" }]]) {
  test(`se cambiano i ${cosa} la cache si svuota e non torna indietro`, async () => {
    await chiedi(`prima ${cosa}`);
    await chiedi(`seconda ${cosa}`);
    versione = { ...versione, ...nuova };
    assert.equal((await chiedi(`prima ${cosa}`)).dallaCache, undefined);
    assert.ok((await chiedi(`prima ${cosa}`)).dallaCache); // ricalcolata e salvata con la versione nuova
    // anche tornando alla versione di partenza, le vecchie risposte non ci sono più
    versione = { documenti: "d1", dati: "x1" };
    assert.equal((await chiedi(`seconda ${cosa}`)).dallaCache, undefined);
  });
}

test("se i contenuti cambiano mentre l'agente risponde, la risposta non si salva", async () => {
  // Il cambio viene notato da un'altra domanda, prima che la prima finisca
  durante = async () => {
    durante = () => {};
    versione = { documenti: "d2", dati: "x1" };
    await chiedi("altra domanda nel frattempo");
  };
  await chiedi("domanda a cavallo");
  assert.equal((await chiedi("domanda a cavallo")).dallaCache, undefined);
  // Il cambio non viene notato da nessuno: la risposta resta legata alla versione vecchia
  versione = { documenti: "d1", dati: "x1" };
  durante = () => { durante = () => {}; versione = { documenti: "d3", dati: "x1" }; };
  await chiedi("domanda a cavallo, bis");
  assert.equal((await chiedi("domanda a cavallo, bis")).dallaCache, undefined);
});

test("versione non nota: si risponde senza cache, che torna utile appena la versione è di nuovo nota", async () => {
  await chiedi("domanda con servizio spento");
  const nota = versione;
  versione = undefined;
  const senza = await chiedi("domanda con servizio spento");
  assert.equal(senza.stato, 200);
  assert.equal(senza.dallaCache, undefined);
  versione = nota;
  assert.ok((await chiedi("domanda con servizio spento")).dallaCache);
});

test("versione dei contenuti: nota solo se rispondono in tempo entrambi i servizi", async () => {
  const indice = async () => "id:50";
  const dataset = async () => "abc";
  const guasto = async () => { throw new Error("spento"); };
  const fermo = () => new Promise(() => {});
  assert.deepEqual(await versioneContenuti({ indice, dataset }), { documenti: "id:50", dati: "abc" });
  assert.equal(await versioneContenuti({ indice: guasto, dataset }), undefined);
  assert.equal(await versioneContenuti({ indice, dataset: guasto }), undefined);
  assert.equal(await versioneContenuti({ indice, dataset: fermo, attesaMs: 20 }), undefined);
});

test("la versione dei dati si legge da GET /version del data agent", async () => {
  let risponde = (res) => res.end(JSON.stringify({ dati: "impronta" }));
  const percorsi = [];
  const finto = http.createServer((req, res) => { percorsi.push(req.url); risponde(res); }).listen(0, "127.0.0.1");
  await new Promise((r) => finto.once("listening", r));
  const precedente = config.dataAgentUrl;
  config.dataAgentUrl = `http://127.0.0.1:${finto.address().port}`;
  try {
    const indice = async () => "id:50";
    assert.deepEqual(await versioneContenuti({ indice }), { documenti: "id:50", dati: "impronta" });
    assert.deepEqual(percorsi, ["/version"]);
    risponde = (res) => { res.statusCode = 404; res.end("{}"); }; // data agent di una versione precedente
    assert.equal(await versioneContenuti({ indice }), undefined);
  } finally {
    config.dataAgentUrl = precedente;
    finto.close();
  }
});

test("cache disattivata: la versione non viene nemmeno chiesta", async () => {
  const precedente = config.responseCacheTtlMs;
  config.responseCacheTtlMs = 0;
  const mai = async () => assert.fail("chiamata inutile");
  try { assert.equal(await versioneContenuti({ indice: mai, dataset: mai }), undefined); }
  finally { config.responseCacheTtlMs = precedente; }
});
