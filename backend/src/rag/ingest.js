// Indicizza in ChromaDB i documenti della knowledge base (data/knowledge_base/*.md, *.txt).
// Uso: npm run ingest   (dalla cartella backend, con il server Chroma già avviato)
import fs from "node:fs/promises";
import path from "node:path";
import { config } from "../config.js";
import { valutaPertinenza } from "../services/reranker.js";
import { chunkDocument } from "./chunker.js";
import { resetCollection, addChunks } from "./vectorStore.js";

const SUPPORTED = new Set([".md", ".txt"]);

async function main() {
  const files = (await fs.readdir(config.knowledgeBaseDir))
    .filter((f) => SUPPORTED.has(path.extname(f).toLowerCase()) && !f.startsWith("_"));

  if (files.length === 0) {
    console.error(`Nessun documento .md o .txt in ${config.knowledgeBaseDir}`);
    process.exit(1);
  }

  const collection = await resetCollection();
  let total = 0;
  for (const file of files) {
    const text = await fs.readFile(path.join(config.knowledgeBaseDir, file), "utf-8");
    const chunks = chunkDocument(text, file);
    await addChunks(collection, chunks);
    total += chunks.length;
    console.log(`  ${file}: ${chunks.length} chunk`);
  }
  console.log(`Indicizzazione completata: ${total} chunk nella collection "${config.chromaCollection}".`);

  // Scarica subito anche il modello di reranking, così la prima domanda non deve aspettarlo
  if (config.rerankerModel) {
    const pronto = await valutaPertinenza("prova", ["prova"]);
    console.log(pronto ? "Modello di reranking pronto." : "Modello di reranking non disponibile: la ricerca funzionerà senza (dettagli nel log).");
  }
}

main().catch((err) => {
  console.error("Errore durante l'indicizzazione:", err.message);
  console.error("Controlla che il server Chroma sia avviato (chroma run --path ./chroma_data --port 8000)");
  console.error("e che il provider di embedding configurato in .env sia raggiungibile.");
  process.exit(1);
});
