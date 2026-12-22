import { ChromaConnectionError } from "chromadb";
import { ErroreStrumento } from "../errors.js";
import { searchDocuments } from "../rag/vectorStore.js";

export async function cercaDocumenti({ query }) {
  let results;
  try {
    results = await searchDocuments(query);
  } catch (err) {
    if (err instanceof ChromaConnectionError) {
      throw new ErroreStrumento("L'archivio dei documenti non è raggiungibile.", { cause: err });
    }
    throw err;
  }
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
