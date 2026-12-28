// Cache delle risposte alle domande ripetute. Vale solo per la PRIMA domanda di una conversazione:
// dopo, la risposta dipende dal contesto. Il confronto è sul testo identico, non per somiglianza:
// "franchigia eventi atmosferici Auto" e "... Casa" sono quasi uguali ma hanno risposte diverse.
// Le risposte salvate appartengono tutte alla stessa versione di documenti e dati (vedi versioni.js):
// quando cambia, la cache si svuota. Con una versione non nota non si legge e non si salva.
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";
import { log } from "./logger.js";
import { MappaConScadenza } from "./scadenze.js";

const risposte = new MappaConScadenza(config.responseCacheTtlMs);
let corrente; // versione a cui appartengono le risposte salvate

const chiave = (domanda) => domanda.trim().replace(/\s+/g, " ").toLowerCase();
const graficoPresente = (url) => fs.existsSync(path.join(config.chartsDir, path.basename(url)));

const cambiati = (versione) => Object.keys(versione).filter((k) => versione[k] !== corrente?.[k]);

function allinea(versione) {
  const nomi = cambiati(versione);
  if (nomi.length === 0) return;
  if (corrente) log.info("cache_svuotata", { cambiati: nomi, risposte: risposte.svuota() });
  corrente = versione;
}

/** Risposta salvata con la data di creazione, o undefined. Se un suo grafico è stato eliminato non vale più. */
export function leggiRisposta(domanda, versione) {
  if (!versione) return undefined;
  allinea(versione);
  const voce = risposte.get(chiave(domanda));
  return voce?.charts.every(graficoPresente) ? voce : undefined;
}

/**
 * Salva solo risposte complete, ottenute con gli strumenti e senza errori: un guasto temporaneo non va ripetuto.
 * "versione" è quella letta PRIMA di calcolare la risposta: se nel frattempo è cambiata, la risposta non si salva.
 */
export function salvaRisposta(domanda, { esito, reply, citazioni, charts, steps }, versione) {
  if (!versione || cambiati(versione).length > 0) return;
  if (esito !== "completata" || steps.length === 0 || !steps.every((s) => s.ok)) return;
  risposte.set(chiave(domanda), { esito, reply, citazioni, charts, steps, dallaCache: new Date().toISOString() });
}

export const pulisciRisposte = () => risposte.pulisci();
