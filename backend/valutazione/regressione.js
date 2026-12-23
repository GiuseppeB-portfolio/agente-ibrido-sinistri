// Regressione a campione sul sistema vero (circa 0,50 USD):  npm run regressione
// Solo alcune domande, accodate allo stesso file:  npm run regressione A05 D03
// Servono i servizi accesi: ChromaDB, data agent e backend. Le domande passano da POST /api/chat, come dalla chat.
// Lo script controlla gli strumenti usati e, dove indicato ("richiesta"), che la richiesta allo strumento
// conservi l'argomento della conversazione. Per il resto affianca risposta e valore atteso: il giudizio sul contenuto resta umano.
import fs from "node:fs";
import path from "node:path";
import { config } from "../src/config.js";

const QUI = import.meta.dirname;
const BASE = `http://localhost:${config.port}`;
const USCITA = path.join(QUI, "risultati_regressione.md");
const PERCORSI = { nessuno: [], documenti: ["cerca_documenti"], dati: ["analizza_dati"], "documenti e dati": ["analizza_dati", "cerca_documenti"] };

const tutti = JSON.parse(fs.readFileSync(path.join(QUI, "regressione.json"), "utf8"));
const scelti = process.argv.slice(2);
const ignoti = scelti.filter((id) => !tutti.some((c) => c.id === id));
if (ignoti.length) {
  console.error(`Domande inesistenti: ${ignoti.join(", ")}. Disponibili: ${tutti.map((c) => c.id).join(", ")}`);
  process.exit(1);
}
const casi = scelti.length ? tutti.filter((c) => scelti.includes(c.id)) : tutti;

const stato = await fetch(`${BASE}/api/health`).then((r) => r.json()).catch(() => ({ backend: "non raggiungibile" }));
if (!["backend", "chroma", "dataAgent"].every((s) => stato[s] === "ok")) {
  console.error("Servizi non pronti, nessuna domanda inviata:", stato);
  process.exit(1);
}

async function chiedi(message, sessionId) {
  const inizio = performance.now();
  const res = await fetch(`${BASE}/api/chat`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ message, sessionId }),
  });
  return { ...(await res.json()), stato: res.status, secondi: (performance.now() - inizio) / 1000 };
}

const titolo = `# Regressione del ${new Date().toLocaleString("it-IT")}\n`;
if (scelti.length) fs.appendFileSync(USCITA, `\n${titolo}`);
else fs.writeFileSync(USCITA, titolo);
let conformi = 0, totale = 0;

for (const { id, domande, percorso, atteso, richiesta } of casi) {
  let sessionId;
  for (const [n, domanda] of domande.entries()) {
    totale++;
    const nome = domande.length > 1 ? `${id}.${n + 1}` : id;
    const r = await chiedi(domanda, sessionId).catch((err) => ({ error: err.message, stato: "-", secondi: 0 }));
    sessionId = r.sessionId;
    const steps = r.steps ?? [];
    const usati = [...new Set(steps.map((s) => s.tool))].sort();
    const falliti = steps.filter((s) => !s.ok).length;
    const richieste = steps.map((s) => s.input?.query ?? s.input?.domanda ?? "");
    const fuoriTema = richiesta ? richieste.filter((t) => !new RegExp(richiesta[n], "is").test(t)) : [];
    const ok = !r.error && !falliti && !fuoriTema.length && usati.join() === PERCORSI[percorso].join();
    conformi += ok;
    console.log(`${ok ? "ok      " : "CONTROLLA"} ${nome}  ${r.secondi.toFixed(1)} s  ${usati.join(" + ") || "nessuno strumento"}${falliti ? `  (${falliti} falliti)` : ""}${fuoriTema.length ? `  argomento perso: "${fuoriTema[0]}"` : ""}${r.error ? `  ${r.error}` : ""}`);
    // Ogni risposta si salva subito: un'interruzione non fa perdere quelle già pagate
    fs.appendFileSync(USCITA, [
      `\n## ${nome} - ${domanda}`,
      `**Atteso** (${percorso}): ${atteso}`,
      `**Strumenti** (${r.secondi.toFixed(1)} s${r.dallaCache ? ", dalla cache" : ""}):`,
      ...steps.map((s) => `- ${s.tool} ${s.ok ? "ok" : `FALLITO: ${s.errore}`}: ${s.input?.query ?? `${s.input?.domanda} [grafico: ${s.input?.grafico}]`}`),
      `\n**Risposta** (stato ${r.stato}):\n\n${r.reply ?? r.error}`,
      `\nCitazioni: ${r.citazioni?.map((c) => c.sezione.split(" > ").at(-1)).join("; ") || "nessuna"}. Grafici: ${r.charts?.length ?? 0}.\n`,
    ].join("\n"));
  }
}
console.log(`\nControlli automatici superati: ${conformi} su ${totale} (le risposte vanno comunque lette)\nRisposte da leggere in ${USCITA}`);
