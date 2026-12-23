// Ricerca nei documenti in tre passi:
//  1. due ricerche indipendenti: vettori (significato) e BM25 (parole esatte);
//  2. fusione delle due classifiche con Reciprocal Rank Fusion, che usa le posizioni e non i punteggi;
//  3. reranking dei candidati e soglia: sotto il punteggio minimo un brano non è pertinente.
// La soglia è sul reranker e non sulla distanza dei vettori: con multilingual-e5-small le distanze delle
// domande pertinenti e di quelle fuori tema si sovrappongono (vedi README, "Ricerca nei documenti").
import { config } from "../config.js";
import { log } from "../logger.js";
import { embed } from "../services/embeddings.js";
import { valutaPertinenza } from "../services/reranker.js";
import { creaBm25 } from "./bm25.js";
import { apriIndice } from "./vectorStore.js";

const RRF_K = 60;

/** Unisce più classifiche di ID in una sola: conta la posizione di ogni ID in ciascuna. */
export function fondiClassifiche(classifiche) {
  const punti = new Map();
  for (const classifica of classifiche) {
    classifica.forEach((id, posizione) => punti.set(id, (punti.get(id) ?? 0) + 1 / (RRF_K + posizione + 1)));
  }
  return [...punti].sort((a, b) => b[1] - a[1]).map(([id]) => id);
}

export function creaRicerca({
  apri = apriIndice,
  incorpora = embed,
  valuta = valutaPertinenza,
  candidati = config.ragCandidates,
  massimo = config.ragTopK,
  soglia = config.rerankerMinScore,
} = {}) {
  let lessicale = null;

  /** Indice BM25 in memoria. Si ricostruisce se la collection cambia, cioè dopo "npm run ingest". */
  async function indiceLessicale(collection) {
    const versione = `${collection.id}:${await collection.count()}`;
    if (lessicale?.versione !== versione) {
      const { ids, documents, metadatas } = await collection.get({ include: ["documents", "metadatas"] });
      const brani = new Map(ids.map((id, i) => [id, { id, testo: documents[i], documento: metadatas[i].source, sezione: metadatas[i].section }]));
      const cerca = creaBm25(documents);
      lessicale = { versione, brani, cerca: (q) => cerca(q).map((r) => ids[r.indice]) };
    }
    return lessicale;
  }

  /** @returns {Promise<Array<{id: string, testo: string, documento: string, sezione: string, punteggio?: number}>>} */
  return async function cercaBrani(domanda) {
    const collection = await apri();
    const [{ brani, cerca }, [vettore]] = await Promise.all([indiceLessicale(collection), incorpora([domanda], "query")]);
    if (brani.size === 0) return [];

    const perVettori = await collection.query({ queryEmbeddings: [vettore], nResults: Math.min(candidati, brani.size), include: ["distances"] });
    const scelti = fondiClassifiche([perVettori.ids[0], cerca(domanda).slice(0, candidati)]).map((id) => brani.get(id)).filter(Boolean);

    const punteggi = await valuta(domanda, scelti.map((b) => b.testo));
    const risultato = punteggi
      ? scelti
          .map((b, i) => ({ ...b, punteggio: punteggi[i] }))
          .filter((b) => b.punteggio >= soglia)
          .sort((a, b) => b.punteggio - a.punteggio)
      : scelti;
    log.info("ricerca_documenti", {
      candidati: scelti.length,
      reranker: Boolean(punteggi),
      migliore: punteggi ? Number(Math.max(...punteggi).toFixed(2)) : undefined,
      restituiti: Math.min(risultato.length, massimo),
    });
    return risultato.slice(0, massimo);
  };
}

export const cercaBrani = creaRicerca();
