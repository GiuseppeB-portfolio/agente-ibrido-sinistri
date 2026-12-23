// Carica i modelli locali all'avvio e li prova una volta: altrimenti l'attesa ricadrebbe sulla prima domanda.
import { config } from "./config.js";
import { log } from "./logger.js";
import { embed } from "./services/embeddings.js";
import { valutaPertinenza } from "./services/reranker.js";

/** Non solleva mai eccezioni: se un modello manca il backend resta acceso e si ritenta alla prima ricerca. */
export async function preriscalda({ incorpora = embed, valuta = valutaPertinenza } = {}) {
  const inizio = performance.now();
  try {
    const [, punteggi] = await Promise.all([
      config.embeddingProvider === "local" && incorpora(["avvio"], "query"), // Voyage è un'API: niente da caricare
      valuta("avvio", ["avvio"]),
    ]);
    log.info("modelli_pronti", { reranker: Boolean(punteggi), ms: Math.round(performance.now() - inizio) });
  } catch (err) {
    log.warn("modelli_non_caricati", { errore: err });
  }
}
