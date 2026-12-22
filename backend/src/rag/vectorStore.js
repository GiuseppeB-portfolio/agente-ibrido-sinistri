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

/** Ricerca semantica: restituisce i chunk più vicini alla domanda, con fonte e distanza. */
export async function searchDocuments(query, k = config.ragTopK) {
  const collection = await getCollection();
  const indexedWith = collection.metadata?.embedding_model;
  if (indexedWith && indexedWith !== embeddingModelId) {
    throw new ErroreStrumento(
      `La knowledge base è indicizzata con "${indexedWith}" ma ora è configurato "${embeddingModelId}". Rilancia: npm run ingest`
    );
  }
  const [queryEmbedding] = await embed([query], "query");
  const res = await collection.query({
    queryEmbeddings: [queryEmbedding],
    nResults: k,
    include: ["documents", "metadatas", "distances"],
  });
  const docs = res.documents?.[0] ?? [];
  return docs.map((text, i) => ({
    text,
    source: res.metadatas[0][i]?.source,
    section: res.metadatas[0][i]?.section,
    distance: res.distances?.[0]?.[i],
  }));
}

export async function heartbeat() {
  return client.heartbeat();
}
