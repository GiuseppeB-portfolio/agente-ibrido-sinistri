// Accesso a ChromaDB (istanza locale). Gli embedding sono calcolati dal modulo embeddings.js
// e passati esplicitamente a Chroma, così indicizzazione e ricerca usano sempre lo stesso modello.
import { ChromaClient } from "chromadb";
import { config, embeddingModelId } from "../config.js";
import { ErroreStrumento } from "../errors.js";
import { embed } from "../services/embeddings.js";

const client = new ChromaClient({ host: config.chromaHost, port: config.chromaPort });

export async function getCollection() {
  return client.getOrCreateCollection({
    name: config.chromaCollection,
    embeddingFunction: null,
    metadata: { "hnsw:space": "cosine", embedding_model: embeddingModelId },
  });
}

export async function resetCollection() {
  try {
    await client.deleteCollection({ name: config.chromaCollection });
  } catch {
    // la collection non esisteva: nulla da fare
  }
  return getCollection();
}

export async function addChunks(collection, chunks) {
  const embeddings = await embed(chunks.map((c) => c.text), "document");
  await collection.add({
    ids: chunks.map((c) => c.id),
    documents: chunks.map((c) => c.text),
    metadatas: chunks.map((c) => c.metadata),
    embeddings,
  });
}

/** Collection pronta per la ricerca: rifiuta un indice creato con un altro modello di embedding. */
export async function apriIndice() {
  const collection = await getCollection();
  const indexedWith = collection.metadata?.embedding_model;
  if (indexedWith && indexedWith !== embeddingModelId) {
    throw new ErroreStrumento(
      `La knowledge base è indicizzata con "${indexedWith}" ma ora è configurato "${embeddingModelId}". Rilancia: npm run ingest`
    );
  }
  return collection;
}

/** Cambia a ogni "npm run ingest", che ricrea la collection. Il conteggio distingue un'indicizzazione ancora in corso. */
export const versioneDi = async (collection) => `${collection.id}:${await collection.count()}`;

/** Versione dei documenti indicizzati. Se la collection non esiste solleva un errore, senza crearla. */
export async function versioneIndice() {
  return versioneDi(await client.getCollection({ name: config.chromaCollection, embeddingFunction: null }));
}

export async function heartbeat() {
  return client.heartbeat();
}
