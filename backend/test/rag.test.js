// Ricerca nei documenti e citazioni: ChromaDB, embedding e reranker simulati.
import assert from "node:assert/strict";
import { test } from "node:test";
import { ChromaConnectionError } from "chromadb";
import { contenutoRisultato, senzaRichiami, testoConCitazioni } from "../src/agent/citazioni.js";
import { creaBm25, parole } from "../src/rag/bm25.js";
import { creaRicerca, fondiClassifiche } from "../src/rag/ricerca.js";
import { valutaPertinenza } from "../src/services/reranker.js";
import { cercaDocumenti } from "../src/tools/ragTool.js";

test("parole: accenti, plurali e sigle", () => {
  assert.deepEqual(parole("Le franchigie della Città"), parole("la franchigia città"));
  assert.deepEqual(parole("KPI-1, art. 148 e comma 2-bis"), ["kpi-1", "art", "148", "comm", "2-bis"]);
});

test("BM25: il termine esatto e raro vince su quelli comuni", () => {
  const cerca = creaBm25(["Codice civile art. 1913", "Codice civile art. 2952", "Altro testo"]);
  assert.equal(cerca("art. 2952 del Codice civile")[0].indice, 1);
  assert.deepEqual(cerca("carbonara"), []);
  assert.deepEqual(creaBm25([])("qualcosa"), []);
});

test("fusione: chi compare in entrambe le classifiche sale", () => {
  assert.deepEqual(fondiClassifiche([["a", "b"], ["b", "c"]]), ["b", "a", "c"]);
});

/** Collection finta: i vettori restituiscono gli ID nell'ordine indicato. */
function ambiente(testi, perVettori) {
  const stato = { letture: 0, versione: "v1", testi };
  stato.apri = async () => ({
    id: stato.versione,
    count: async () => stato.testi.length,
    get: async () => {
      stato.letture++;
      return { ids: stato.testi.map((_, i) => `id${i}`), documents: stato.testi, metadatas: stato.testi.map((_, i) => ({ source: "m.md", section: `S${i}` })) };
    },
    query: async ({ nResults }) => ({ ids: [perVettori.slice(0, nResults)] }),
  });
  return stato;
}
const crea = (stato, valuta, extra) => creaRicerca({ apri: stato.apri, incorpora: async () => [[1]], valuta, candidati: 2, massimo: 2, soglia: -4, ...extra });

test("un brano trovato solo da BM25 arriva al reranker, che decide l'ordine", async () => {
  const stato = ambiente(["uno", "due", "sigla KPI-1"], ["id0", "id1", "id2"]);
  const r = await crea(stato, async (_q, testi) => testi.map((t) => (t.includes("KPI-1") ? 5 : 0)))("KPI-1");
  assert.equal(r[0].id, "id2");
  assert.equal(r.length, 2);
  assert.deepEqual([r[0].documento, r[0].sezione], ["m.md", "S2"]);
});

test("sotto la soglia non resta nulla: domanda fuori tema", async () => {
  const stato = ambiente(["uno", "due"], ["id0", "id1"]);
  assert.deepEqual(await crea(stato, async (_q, testi) => testi.map(() => -4.1))("carbonara"), []);
  assert.equal((await crea(stato, async (_q, testi) => testi.map(() => -4))("uno")).length, 2);
});

test("senza reranker la ricerca prosegue con la sola fusione", async () => {
  assert.equal(await valutaPertinenza("d", ["t"]), null); // disattivato nei test
  const r = await crea(ambiente(["uno", "due"], ["id0", "id1"]), async () => null)("due");
  assert.equal(r[0].id, "id1");
});

test("l'indice BM25 si ricostruisce solo se la collection cambia; archivio vuoto", async () => {
  const stato = ambiente(["uno"], ["id0"]);
  const cerca = crea(stato, async () => null);
  await cerca("uno");
  await cerca("uno");
  assert.equal(stato.letture, 1);
  stato.versione = "v2";
  stato.testi = ["nuovo"];
  assert.equal((await cerca("nuovo"))[0].testo, "nuovo");
  assert.equal(stato.letture, 2);
  assert.deepEqual(await crea(ambiente([], []), async () => assert.fail("nulla da valutare"))("x"), []);
});

test("cerca_documenti: paragrafi senza il titolo, nessun risultato, archivio spento", async () => {
  const brano = { testo: "2 > 2.6 Kasko\n\nCosa copre.\n\n500 euro", documento: "m.md", sezione: "2 > 2.6 Kasko" };
  assert.deepEqual((await cercaDocumenti({ query: "q" }, async () => [brano])).risultati, [{ documento: "m.md", sezione: "2 > 2.6 Kasko", paragrafi: ["Cosa copre.", "500 euro"] }]);
  const vuoto = await cercaDocumenti({ query: "q" }, async () => []);
  assert.match(contenutoRisultato(vuoto), /Nessun documento pertinente/);
  await assert.rejects(cercaDocumenti({ query: "q" }, async () => { throw new ChromaConnectionError("giù"); }), { name: "ErroreStrumento" });
});

const cita = (indice, blocco = 0) => ({ type: "search_result_location", source: "m.md", title: `S${indice}`, cited_text: `t${indice}`, search_result_index: indice, start_block_index: blocco, end_block_index: blocco + 1 });
const blocco = (text, ...citations) => ({ type: "text", text, ...(citations.length && { citations }) });

test("citazioni: stessa fonte stesso numero, richiami prima degli spazi e dentro le celle", () => {
  const { testo, citazioni } = testoConCitazioni([
    blocco("Prima.\n\n", cita(3)), blocco("Seconda", cita(1), cita(3)), blocco("\n\n| Kasko "), blocco("| 500 |\n", cita(1)), blocco("| RC | 0 |"),
  ]);
  assert.equal(testo, "Prima.[^1]\n\nSeconda[^2][^1]\n\n| Kasko | 500[^2] |\n| RC | 0 |");
  assert.deepEqual(citazioni.map((c) => c.testo), ["t3", "t1"]);
  assert.equal(senzaRichiami(testo), "Prima.\n\nSeconda\n\n| Kasko | 500 |\n| RC | 0 |");
});

test("risposta senza citazioni o senza testo", () => {
  assert.deepEqual(testoConCitazioni([blocco("Ciao")]), { testo: "Ciao", citazioni: [] });
  assert.deepEqual(testoConCitazioni([]), { testo: "", citazioni: [] });
});
