// Versione dei contenuti da cui dipendono le risposte: documenti indicizzati e dataset caricato.
// La cache la confronta a ogni prima domanda: se è cambiata, le risposte salvate non valgono più.
import { config } from "./config.js";
import { log } from "./logger.js";
import { versioneIndice } from "./rag/vectorStore.js";

// Entrambi i servizi rispondono in pochi millisecondi: oltre questo tempo conviene rinunciare alla cache
const ATTESA_MS = 1000;

function entro(promessa, ms) {
  let timer;
  const scadenza = new Promise((_, rifiuta) => { timer = setTimeout(() => rifiuta(new Error(`nessuna risposta entro ${ms} ms`)), ms); });
  return Promise.race([promessa, scadenza]).finally(() => clearTimeout(timer));
}

/** Impronta dei dati che il data agent ha in memoria: cambia al suo riavvio, se il CSV o la pulizia sono cambiati. */
async function versioneDataset() {
  const res = await fetch(`${config.dataAgentUrl}/version`, { signal: AbortSignal.timeout(ATTESA_MS) });
  const { dati } = res.ok ? await res.json() : {};
  if (!dati) throw new Error(`il data agent non indica la versione dei dati (stato ${res.status})`);
  return dati;
}

/** @returns {Promise<{documenti: string, dati: string} | undefined>} undefined se una delle due non è nota: la cache non si usa. */
export async function versioneContenuti({ indice = versioneIndice, dataset = versioneDataset, attesaMs = ATTESA_MS } = {}) {
  if (!config.responseCacheTtlMs) return undefined; // cache disattivata: inutile chiedere
  try {
    const [documenti, dati] = await entro(Promise.all([indice(), dataset()]), attesaMs);
    return { documenti, dati };
  } catch (err) {
    log.warn("cache_non_usata", { motivo: "versione di documenti o dati non disponibile", errore: err.message });
    return undefined;
  }
}
