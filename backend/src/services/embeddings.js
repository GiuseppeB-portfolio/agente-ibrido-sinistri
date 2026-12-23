// Embedding per la RAG. Anthropic non offre un modello di embedding: si sceglie da .env tra
//  - "local":  modello multilingue eseguito in locale con transformers.js (nessuna chiave, nessun costo;
//              al primo avvio il modello viene scaricato e poi resta in cache)
//  - "voyage": API di Voyage AI, il fornitore indicato nella documentazione Anthropic (richiede VOYAGE_API_KEY)
import { config } from "../config.js";
import { log } from "../logger.js";

/**
 * @param {string[]} texts
 * @param {"document"|"query"} inputType  i modelli di retrieval distinguono testi indicizzati e domande
 * @returns {Promise<number[][]>}
 */
export async function embed(texts, inputType = "document") {
  return config.embeddingProvider === "voyage" ? embedVoyage(texts, inputType) : embedLocal(texts, inputType);
}

// --- Locale (transformers.js) ---------------------------------------------------------
let extractorPromise = null;

/** La promessa si salva subito: chi arriva durante il caricamento la attende, senza caricare un secondo modello. */
function getExtractor() {
  extractorPromise ??= (async () => {
    const { pipeline } = await import("@huggingface/transformers");
    log.info("embedding_caricamento", { modello: config.localEmbeddingModel, nota: "il primo avvio può richiedere qualche minuto" });
    return pipeline("feature-extraction", config.localEmbeddingModel, { dtype: "q8" });
  })().catch((err) => {
    extractorPromise = null; // permette un nuovo tentativo alla richiesta successiva
    throw new Error(`Impossibile caricare il modello di embedding locale (${err.message}). Al primo avvio serve la connessione a Internet per scaricarlo.`);
  });
  return extractorPromise;
}

async function embedLocal(texts, inputType, batchSize = 32) {
  const extractor = await getExtractor();
  // I modelli della famiglia E5 richiedono i prefissi "query: " e "passage: "
  const isE5 = /e5/i.test(config.localEmbeddingModel);
  const prefix = isE5 ? (inputType === "query" ? "query: " : "passage: ") : "";
  const vectors = [];
  for (let i = 0; i < texts.length; i += batchSize) {
    const batch = texts.slice(i, i + batchSize).map((t) => prefix + t);
    const output = await extractor(batch, { pooling: "mean", normalize: true });
    vectors.push(...output.tolist());
  }
  return vectors;
}

// --- Voyage AI ------------------------------------------------------------------------
async function embedVoyage(texts, inputType, batchSize = 64) {
  const vectors = [];
  for (let i = 0; i < texts.length; i += batchSize) {
    const res = await fetch(`${config.voyageBaseUrl}/embeddings`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Authorization: `Bearer ${config.voyageApiKey}` },
      body: JSON.stringify({ input: texts.slice(i, i + batchSize), model: config.voyageModel, input_type: inputType }),
    });
    if (!res.ok) throw new Error(`Voyage AI ha risposto con errore ${res.status}: ${(await res.text()).slice(0, 300)}`);
    const data = await res.json();
    vectors.push(...data.data.sort((a, b) => a.index - b.index).map((d) => d.embedding));
  }
  return vectors;
}
