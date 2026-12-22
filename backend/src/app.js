// Applicazione Express: separata da server.js per poterla provare senza aprire una porta fissa.
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import cors from "cors";
import express from "express";
import { z } from "zod";
import { config } from "./config.js";
import { comeRispostaHttp } from "./errors.js";
import { conRichiesta, idRichiesta, log } from "./logger.js";
import { runAgent } from "./agent/orchestrator.js";
import { getHistory, appendTurn, resetSession } from "./sessions.js";
import { heartbeat } from "./rag/vectorStore.js";

const RichiestaChat = z.object({
  message: z.string().trim().min(1).max(4000),
  sessionId: z.string().min(1).max(100),
});

export function creaApp({ agente = runAgent } = {}) {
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
      return res.status(400).json({ error: "Servono 'message' (testo, massimo 4000 caratteri) e 'sessionId'." });
    }
    const { message, sessionId } = input.data;
    // Il testo delle domande può contenere dati personali: compare solo a livello debug
    log.debug("domanda", { testo: message });
    const { esito, ...risultato } = await agente(getHistory(sessionId), message);
    // Una richiesta rifiutata resterebbe nel contesto e farebbe rifiutare anche le successive
    if (esito !== "rifiutata") appendTurn(sessionId, message, risultato.reply);
    log.info("chat", { sessione: sessionId.slice(0, 8), esito, strumenti: risultato.steps.map((s) => s.tool) });
    res.json(risultato);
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
  app.use((err, _req, res, next) => {
    if (res.headersSent) return next(err);
    if (err.type?.startsWith("entity.")) return res.status(err.status).json({ error: "Richiesta non valida." });
    const { status, error } = comeRispostaHttp(err);
    log.error("errore", { errore: err, stato: status });
    res.status(status).json({ error, requestId: idRichiesta() });
  });

  return app;
}
