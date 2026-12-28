// Applicazione Express: separata da server.js per poterla provare senza aprire una porta fissa.
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import cors from "cors";
import express from "express";
import { z } from "zod";
import { config } from "./config.js";
import { comeRispostaHttp } from "./errors.js";
import { apriFlusso } from "./flusso.js";
import { conRichiesta, idRichiesta, log } from "./logger.js";
import { senzaRichiami } from "./agent/citazioni.js";
import { runAgent } from "./agent/orchestrator.js";
import { leggiRisposta, salvaRisposta } from "./cacheRisposte.js";
import { appendTurn, creaSessione, getHistory, resetSession } from "./sessions.js";
import { heartbeat } from "./rag/vectorStore.js";
import { versioneContenuti } from "./versioni.js";

const RichiestaChat = z.object({
  message: z.string().trim().min(1).max(4000),
  // Assente alla prima domanda: la sessione la crea il server
  sessionId: z.string().min(1).max(100).nullish(),
});

const SESSIONE_ASSENTE =
  "La conversazione non è più disponibile: è scaduta per inattività o il server è stato riavviato. " +
  "Scrivi di nuovo la domanda in modo completo: inizierà una nuova conversazione.";

export function creaApp({ agente = runAgent, leggiVersione = versioneContenuti } = {}) {
  const app = express();
  app.use(cors({ origin: config.frontendOrigin, exposedHeaders: ["X-Request-ID"] }));

  // L'ID nasce qui, non nel client, e accompagna la richiesta fino al data agent
  app.use((req, res, next) => {
    const requestId = randomUUID();
    res.set("X-Request-ID", requestId);
    conRichiesta(requestId, () => {
      const inizio = performance.now();
      const livello = req.path.startsWith("/api/") && req.path !== "/api/health" ? "info" : "debug";
      res.on("finish", () =>
        log[livello]("richiesta", { metodo: req.method, percorso: req.path, stato: res.statusCode, ms: Math.round(performance.now() - inizio) })
      );
      next();
    });
  });
  app.use(express.json({ limit: "1mb" }));

  // I grafici salvati dal data agent vengono serviti come file statici
  fs.mkdirSync(config.chartsDir, { recursive: true });
  app.use("/charts", express.static(config.chartsDir));

  app.post("/api/chat", async (req, res) => {
    const input = RichiestaChat.safeParse(req.body);
    if (!input.success) {
      return res.status(400).json({ error: "Serve 'message' (testo, massimo 4000 caratteri)." });
    }
    const { message, sessionId } = input.data;
    // Il testo delle domande può contenere dati personali: compare solo a livello debug
    log.debug("domanda", { testo: message });
    const cronologia = sessionId ? getHistory(sessionId) : [];
    // Rispondere senza il contesto che l'utente vede ancora a schermo darebbe risposte fuorvianti
    if (!cronologia) return res.status(410).json({ error: SESSIONE_ASSENTE });

    // Streaming solo a chi lo chiede: gli errori qui sopra e i client senza SSE ricevono JSON
    const flusso = req.accepts(["json", "text/event-stream"]) === "text/event-stream" ? apriFlusso(res) : undefined;
    res.locals.flusso = flusso;
    // Se l'utente chiude la pagina è inutile continuare a pagare token
    const interruzione = new AbortController();
    res.on("close", () => { if (!res.writableFinished) interruzione.abort(); });

    const primaDomanda = cronologia.length === 0;
    const versione = primaDomanda ? await leggiVersione() : undefined;
    const salvata = leggiRisposta(message, versione);
    const completa = salvata ?? (await agente(cronologia, message, { emetti: flusso?.invia, segnale: interruzione.signal }));
    if (!salvata) salvaRisposta(message, completa, versione);

    const { esito, ...risultato } = completa;
    const sessione = sessionId ?? creaSessione();
    // Una richiesta rifiutata resterebbe nel contesto e farebbe rifiutare anche le successive
    if (esito !== "rifiutata") appendTurn(sessione, message, senzaRichiami(risultato.reply));
    log.info("chat", { sessione: sessione.slice(0, 8), esito, cache: Boolean(salvata), strumenti: risultato.steps.map((s) => s.tool) });
    const corpo = { ...risultato, sessionId: sessione };
    if (flusso) flusso.chiudi("fine", corpo);
    else res.json(corpo);
  });

  app.post("/api/reset", (req, res) => {
    const { sessionId } = req.body ?? {};
    if (sessionId) resetSession(sessionId);
    res.json({ ok: true });
  });

  app.get("/api/health", async (_req, res) => {
    const status = { backend: "ok", chroma: "non raggiungibile", dataAgent: "non raggiungibile" };
    try { await heartbeat(); status.chroma = "ok"; } catch { /* resta non raggiungibile */ }
    try {
      const r = await fetch(`${config.dataAgentUrl}/health`, { signal: AbortSignal.timeout(3000) });
      if (r.ok) status.dataAgent = "ok";
    } catch { /* resta non raggiungibile */ }
    res.json(status);
  });

  // Unico punto in cui un errore diventa risposta: Express 5 vi porta anche quelli delle funzioni async
  app.use((err, req, res, next) => {
    if (res.destroyed) return log.info("richiesta_interrotta", { percorso: req.path });
    const { flusso } = res.locals;
    if (res.headersSent && !flusso) return next(err);
    if (err.type?.startsWith("entity.")) return res.status(err.status).json({ error: "Richiesta non valida." });
    const { status, error } = comeRispostaHttp(err);
    log.error("errore", { errore: err, stato: status });
    const corpo = { error, requestId: idRichiesta() };
    if (flusso) flusso.chiudi("errore", corpo);
    else res.status(status).json(corpo);
  });

  return app;
}
