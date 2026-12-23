// Misura la ricerca nei documenti su domande con la sezione attesa. Non chiama Claude: nessun costo.
// Uso, dalla cartella backend e con ChromaDB avviato e indicizzato:  npm run valuta-rag
// "taratura" è servita a scegliere modello e soglia. "verifica" è stata scritta dopo; ha portato un solo ritocco: soglia da -3,5 a -4.
import fs from "node:fs";
process.env.LOG_LEVEL = "warn";
const { config } = await import("../src/config.js");
const { creaRicerca } = await import("../src/rag/ricerca.js");
const { apriIndice } = await import("../src/rag/vectorStore.js");
const { embed } = await import("../src/services/embeddings.js");
const { valutaPertinenza } = await import("../src/services/reranker.js");

const insiemi = JSON.parse(fs.readFileSync(new URL("./domande.json", import.meta.url), "utf-8"));
const numeroSezione = (sezione) => sezione.split(" > ").at(-1).match(/^(\d+(?:\.\d+)?|Riferimenti)/)?.[1];

/** La ricerca di partenza: solo vettori, nessuna soglia. */
async function soloVettori(domanda) {
  const [vettore] = await embed([domanda], "query");
  const r = await (await apriIndice()).query({ queryEmbeddings: [vettore], nResults: config.ragTopK, include: ["metadatas"] });
  return r.metadatas[0].map((m) => ({ sezione: m.section }));
}
if (!(await valutaPertinenza("prova", ["prova"]))) throw new Error("Reranker non disponibile: la misura non sarebbe valida.");
const metodi = { "solo vettori": soloVettori, "ibrida senza reranking": creaRicerca({ valuta: async () => null }), "ibrida + reranking + soglia": creaRicerca() };

for (const [insieme, { pertinenti, fuoriTema }] of Object.entries(insiemi)) {
  console.log(`\n${insieme.toUpperCase()}: ${pertinenti.length} domande pertinenti, ${fuoriTema.length} fuori tema`);
  for (const [nome, cerca] of Object.entries(metodi)) {
    const inizio = performance.now();
    const mancate = [];
    let prime = 0, trovate = 0, brani = 0, bloccate = 0;
    for (const { domanda, sezioni } of pertinenti) {
      const risultati = await cerca(domanda);
      const posizione = risultati.findIndex((r) => sezioni.includes(numeroSezione(r.sezione)));
      brani += risultati.length;
      if (posizione === 0) prime++;
      if (posizione >= 0) trovate++;
      else mancate.push(domanda);
    }
    for (const domanda of fuoriTema) if ((await cerca(domanda)).length === 0) bloccate++;
    const ms = Math.round((performance.now() - inizio) / (pertinenti.length + fuoriTema.length));
    console.log(`  ${nome.padEnd(28)} prima ${prime}/${pertinenti.length}  tra i primi ${config.ragTopK} ${trovate}/${pertinenti.length}  fuori tema bloccate ${bloccate}/${fuoriTema.length}  brani medi ${(brani / pertinenti.length).toFixed(1)}  ${ms} ms`);
    if (mancate.length) console.log(`    mancate: ${mancate.join(" | ")}`);
  }
}
