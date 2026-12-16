import express from "express";
import cors from "cors";
import fs from "node:fs";
import { config, embeddingModelId } from "./config.js";
import { runAgent } from "./agent/orchestrator.js";
import { getHistory, appendTurn, resetSession } from "./sessions.js";
import { heartbeat } from "./rag/vectorStore.js";

const app = express();
app.use(cors({ origin: config.frontendOrigin }));
app.use(express.json({ limit: "1mb" }));

// I grafici salvati dal data agent vengono serviti come file statici
fs.mkdirSync(config.chartsDir, { recursive: true });
app.use("/charts", express.static(config.chartsDir));

app.post("/api/chat", async (req, res) => {
  const { message, sessionId } = req.body ?? {};
  if (typeof message !== "string" || !message.trim() || typeof sessionId !== "string") {
    return res.status(400).json({ error: "Servono 'message' (testo) e 'sessionId'." });
  }
  try {
    const history = getHistory(sessionId);
    const result = await runAgent(history, message.trim());
    appendTurn(sessionId, message.trim(), result.reply);
    console.log(`[chat] ${sessionId.slice(0, 8)} | strumenti: ${result.steps.map((s) => s.tool).join(", ") || "nessuno"}`);
    res.json(result);
  } catch (err) {
    console.error("[chat] errore:", err);
    res.status(500).json({ error: "Errore interno durante l'elaborazione della richiesta." });
  }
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

app.listen(config.port, () => {
  console.log(`Backend in ascolto su http://localhost:${config.port}`);
  console.log(`Modello: ${config.claudeModel} | Embedding: ${embeddingModelId} | Chroma: ${config.chromaHost}:${config.chromaPort} | Data agent: ${config.dataAgentUrl}`);
});
