import { searchDocuments } from "../rag/vectorStore.js";

export async function cercaDocumenti({ query }) {
  const results = await searchDocuments(query);
  if (results.length === 0) {
    return { risultati: [], nota: "Nessun documento pertinente trovato." };
  }
  return {
    risultati: results.map((r, i) => ({
      n: i + 1,
      fonte: `${r.source} - ${r.section}`,
      testo: r.text,
      distanza: r.distance != null ? Number(r.distance.toFixed(3)) : null,
    })),
  };
}
