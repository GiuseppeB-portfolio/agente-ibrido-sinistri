// Reranking: un cross-encoder legge domanda e brano insieme e dà un punteggio di pertinenza.
// Gira in locale con transformers.js, come gli embedding: nessuna chiave e nessun costo.
import { config } from "../config.js";
import { log } from "../logger.js";

const MAX_TOKEN = 512;
let caricamento = null;

function carica() {
  caricamento ??= (async () => {
    const { AutoModelForSequenceClassification, AutoTokenizer } = await import("@huggingface/transformers");
    log.info("reranker_caricamento", { modello: config.rerankerModel, nota: "il primo avvio scarica circa 300 MB" });
    const [tokenizer, model] = await Promise.all([
      AutoTokenizer.from_pretrained(config.rerankerModel),
      AutoModelForSequenceClassification.from_pretrained(config.rerankerModel, { dtype: "q8" }),
    ]);
    return { tokenizer, model };
  })().catch((err) => {
    caricamento = null; // permette un nuovo tentativo alla richiesta successiva
    throw err;
  });
  return caricamento;
}

/**
 * Punteggio di ogni testo rispetto alla domanda: più alto, più pertinente.
 * Restituisce null se il modello è disattivato o non disponibile: la ricerca prosegue senza.
 * @returns {Promise<number[] | null>}
 */
export async function valutaPertinenza(domanda, testi) {
  if (!config.rerankerModel) return null;
  try {
    const { tokenizer, model } = await carica();
    const punteggi = [];
    // Un testo alla volta: in gruppo i testi corti vengono allungati fino al più lungo, senza guadagno su CPU
    for (const testo of testi) {
      const input = tokenizer(domanda, { text_pair: testo, truncation: true, max_length: MAX_TOKEN });
      punteggi.push((await model(input)).logits.tolist()[0][0]);
    }
    return punteggi;
  } catch (err) {
    log.warn("reranker_non_disponibile", { modello: config.rerankerModel, errore: err });
    return null;
  }
}
