import { config, embeddingModelId } from "./config.js";
import { creaApp } from "./app.js";
import { log } from "./logger.js";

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
  });
});
