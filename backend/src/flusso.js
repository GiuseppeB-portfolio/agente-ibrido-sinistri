// Risposta in streaming con Server-Sent Events: ogni evento ha un nome e un corpo JSON.
//   testo      { delta }          pezzo di testo scritto da Claude
//   strumenti  { nomi }           partono gli strumenti: il testo ricevuto fin qui era provvisorio
//   strumento  { indice, ok }     uno di questi strumenti ha finito
//   fine       { reply, ... }     risposta definitiva, identica a quella in JSON: sostituisce il testo ricevuto
//   errore     { error, ... }     al posto di "fine": a flusso aperto lo stato HTTP non si può più cambiare
const BATTITO_MS = 15_000;

/** Apre il flusso. Il battito è un commento SSE: evita che un proxy chiuda la connessione durante le analisi lunghe. */
export function apriFlusso(res) {
  res.set({ "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform" });
  res.flushHeaders();
  const battito = setInterval(() => res.write(": attesa\n\n"), BATTITO_MS);
  res.on("close", () => clearInterval(battito));

  // JSON.stringify non produce mai a capo: un evento sta sempre su una sola riga "data"
  const invia = (evento, dati) => {
    if (!res.destroyed) res.write(`event: ${evento}\ndata: ${JSON.stringify(dati)}\n\n`);
  };
  const chiudi = (evento, dati) => {
    invia(evento, dati);
    res.end();
  };
  return { invia, chiudi };
}
