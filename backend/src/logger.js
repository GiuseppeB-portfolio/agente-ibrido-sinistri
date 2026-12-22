// Log strutturati: una riga JSON per evento, con livello e ID della richiesta.
// L'ID viaggia in AsyncLocalStorage: chi scrive un log non deve passarlo a mano.
//   LOG_LEVEL  = debug | info | warn | error   (predefinito: info)
//   LOG_FORMAT = json | testo                  (testo: più leggibile nel terminale)
import { AsyncLocalStorage } from "node:async_hooks";

const LIVELLI = { debug: 10, info: 20, warn: 30, error: 40 };
const contesto = new AsyncLocalStorage();

/** Esegue fn associando l'ID a tutti i log scritti durante la sua esecuzione. */
export const conRichiesta = (requestId, fn) => contesto.run({ requestId }, fn);
export const idRichiesta = () => contesto.getStore()?.requestId;

export function creaLogger({ livello = "info", formato = "json", scrivi = (riga) => process.stdout.write(riga + "\n") } = {}) {
  if (!(livello in LIVELLI)) throw new Error(`LOG_LEVEL non valido: "${livello}". Valori ammessi: ${Object.keys(LIVELLI).join(", ")}.`);
  if (!["json", "testo"].includes(formato)) throw new Error(`LOG_FORMAT non valido: "${formato}". Valori ammessi: json, testo.`);

  const emetti = (nome) => (evento, campi = {}) => {
    if (LIVELLI[nome] < LIVELLI[livello]) return;
    const voce = { ts: new Date().toISOString(), livello: nome, servizio: "backend", requestId: idRichiesta(), evento };
    for (const [k, v] of Object.entries(campi)) voce[k] = v instanceof Error ? { nome: v.name, messaggio: v.message, stack: v.stack } : v;
    scrivi(formato === "json" ? JSON.stringify(voce) : comeTesto(voce));
  };
  return Object.fromEntries(Object.keys(LIVELLI).map((nome) => [nome, emetti(nome)]));
}

function comeTesto({ ts, livello, servizio, requestId, evento, ...campi }) {
  const dettagli = Object.entries(campi)
    .filter(([, v]) => v !== undefined)
    .map(([k, v]) => `${k}=${typeof v === "object" ? (v?.stack ?? JSON.stringify(v)) : v}`)
    .join(" ");
  return `${ts.slice(11, 23)} ${livello.toUpperCase().padEnd(5)} [${servizio}] ${requestId ? requestId.slice(0, 8) + " " : ""}${evento} ${dettagli}`.trimEnd();
}

export const log = creaLogger({
  livello: (process.env.LOG_LEVEL || "info").toLowerCase(),
  formato: (process.env.LOG_FORMAT || "json").toLowerCase(),
});
