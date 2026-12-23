import { config, embeddingModelId } from "./config.js";
import { creaApp } from "./app.js";
import { log } from "./logger.js";
import { pulisciRisposte } from "./cacheRisposte.js";
import { preriscalda } from "./preriscaldamento.js";
import { pulisciSessioni } from "./sessions.js";

// Le voci scadute sono già ignorate: qui si libera solo la memoria
const OGNI_ORA_MS = 60 * 60 * 1000;
setInterval(() => {
  log.info("pulizia_memoria", { sessioni: pulisciSessioni(), risposte: pulisciRisposte() });
}, OGNI_ORA_MS).unref();

creaApp().listen(config.port, (err) => {
  if (err) {
    log.error("avvio_fallito", { errore: err });
    process.exit(1);
  }
  log.info("avvio", {
    indirizzo: `http://localhost:${config.port}`,
    modello: config.claudeModel,
    embedding: embeddingModelId,
    chroma: `${config.chromaHost}:${config.chromaPort}`,
    dataAgent: config.dataAgentUrl,
    sessioniMinuti: config.sessionTtlMs / 60_000,
    cacheOre: config.responseCacheTtlMs / 3_600_000,
  });
  preriscalda(); // senza attendere: il server risponde già
});
