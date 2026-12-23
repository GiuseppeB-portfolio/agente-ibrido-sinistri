// Cache delle risposte alle domande ripetute. Vale solo per la PRIMA domanda di una conversazione:
// dopo, la risposta dipende dal contesto. Il confronto è sul testo identico, non per somiglianza:
// "franchigia eventi atmosferici Auto" e "... Casa" sono quasi uguali ma hanno risposte diverse.
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";
import { MappaConScadenza } from "./scadenze.js";

const risposte = new MappaConScadenza(config.responseCacheTtlMs);

const chiave = (domanda) => domanda.trim().replace(/\s+/g, " ").toLowerCase();
const graficoPresente = (url) => fs.existsSync(path.join(config.chartsDir, path.basename(url)));

/** Risposta salvata con la data di creazione, o undefined. Se un suo grafico è stato eliminato non vale più. */
export function leggiRisposta(domanda) {
  const voce = risposte.get(chiave(domanda));
  return voce?.charts.every(graficoPresente) ? voce : undefined;
}

/** Salva solo risposte complete, ottenute con gli strumenti e senza errori: un guasto temporaneo non va ripetuto. */
export function salvaRisposta(domanda, { esito, reply, citazioni, charts, steps }) {
  if (esito !== "completata" || steps.length === 0 || !steps.every((s) => s.ok)) return;
  risposte.set(chiave(domanda), { esito, reply, citazioni, charts, steps, dallaCache: new Date().toISOString() });
}

export const pulisciRisposte = () => risposte.pulisci();
