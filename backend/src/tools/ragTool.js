import { ChromaConnectionError } from "chromadb";
import { ErroreStrumento } from "../errors.js";
import { cercaBrani } from "../rag/ricerca.js";

/** Il titolo della sezione apre ogni chunk e viene inviato a parte: qui restano i paragrafi, l'unità minima citabile. */
const paragrafi = ({ testo, sezione }) =>
  testo.split(/\n\s*\n/).map((p) => p.trim()).filter((p) => p && p !== sezione);

export async function cercaDocumenti({ query }, cerca = cercaBrani) {
  let brani;
  try {
    brani = await cerca(query);
  } catch (err) {
    if (err instanceof ChromaConnectionError) {
      throw new ErroreStrumento("L'archivio dei documenti non è raggiungibile.", { cause: err });
    }
    throw err;
  }
  if (brani.length === 0) {
    return { risultati: [], nota: "Nessun documento pertinente trovato: la documentazione interna non tratta questo argomento." };
  }
  return { risultati: brani.map((b) => ({ documento: b.documento, sezione: b.sezione, paragrafi: paragrafi(b) })) };
}
