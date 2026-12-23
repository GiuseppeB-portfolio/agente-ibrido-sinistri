// Configurazione centralizzata: legge il file .env dalla root del progetto.
import path from "node:path";
import { fileURLToPath } from "node:url";
import dotenv from "dotenv";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
export const ROOT_DIR = path.resolve(__dirname, "..", "..");

dotenv.config({ path: path.join(ROOT_DIR, ".env"), quiet: true });

function required(name) {
  const value = process.env[name];
  if (!value) {
    throw new Error(`Variabile d'ambiente mancante: ${name}. Controlla il file .env nella root del progetto.`);
  }
  return value;
}

function numero(name, predefinito) {
  const value = Number(process.env[name] || predefinito);
  if (!Number.isFinite(value)) throw new Error(`${name} non valido: "${process.env[name]}". Serve un numero.`);
  return value;
}

/** Durata letta dal .env. 0 è ammesso; un testo non numerico ferma l'avvio invece di disattivare la scadenza. */
function durata(name, predefinita, unitaMs) {
  const value = Number(process.env[name] || predefinita);
  if (!(value >= 0)) throw new Error(`${name} non valido: "${process.env[name]}". Serve un numero maggiore o uguale a 0.`);
  return value * unitaMs;
}

const embeddingProvider = (process.env.EMBEDDING_PROVIDER || "local").toLowerCase();
if (!["local", "voyage"].includes(embeddingProvider)) {
  throw new Error(`EMBEDDING_PROVIDER non valido: "${embeddingProvider}". Valori ammessi: local, voyage.`);
}

export const config = {
  // Claude (Anthropic)
  anthropicApiKey: required("ANTHROPIC_API_KEY"),
  claudeModel: process.env.CLAUDE_MODEL || "claude-sonnet-5-5",
  maxTokens: Number(process.env.CLAUDE_MAX_TOKENS || 4096),
  claudeMaxRetries: Number(process.env.CLAUDE_MAX_RETRIES || 4),
  claudeTimeoutMs: Number(process.env.CLAUDE_TIMEOUT_MS || 120000),

  // Embedding per la RAG (Anthropic non offre un modello di embedding)
  embeddingProvider,
  localEmbeddingModel: process.env.LOCAL_EMBEDDING_MODEL || "Xenova/multilingual-e5-small",
  voyageApiKey: embeddingProvider === "voyage" ? required("VOYAGE_API_KEY") : process.env.VOYAGE_API_KEY,
  voyageModel: process.env.VOYAGE_MODEL || "voyage-4-lite",
  voyageBaseUrl: process.env.VOYAGE_BASE_URL || "https://api.voyageai.com/v1",

  port: Number(process.env.BACKEND_PORT || 3001),
  frontendOrigin: process.env.FRONTEND_ORIGIN || "http://localhost:5173",

  chromaHost: process.env.CHROMA_HOST || "localhost",
  chromaPort: Number(process.env.CHROMA_PORT || 8000),
  chromaCollection: process.env.CHROMA_COLLECTION || "kb_sinistri_penisola",
  ragTopK: numero("RAG_TOP_K", 5),
  ragCandidates: numero("RAG_CANDIDATES", 10),
  // Vuoto nel .env = reranking disattivato; variabile assente = modello predefinito
  rerankerModel: process.env.RERANKER_MODEL ?? "Horizon-Labs/multilingual-reranker-small",
  rerankerMinScore: numero("RERANKER_MIN_SCORE", -4),

  dataAgentUrl: process.env.DATA_AGENT_URL || "http://localhost:8001",
  dataAgentTimeoutMs: Number(process.env.DATA_AGENT_TIMEOUT_MS || 180000),

  knowledgeBaseDir: path.join(ROOT_DIR, "data", "knowledge_base"),
  chartsDir: path.join(ROOT_DIR, "data_agent", "charts"),

  maxToolIterations: Number(process.env.MAX_TOOL_ITERATIONS || 5),
  maxHistoryMessages: Number(process.env.MAX_HISTORY_MESSAGES || 20),

  sessionTtlMs: durata("SESSION_TTL_MINUTES", 120, 60_000),
  responseCacheTtlMs: durata("RESPONSE_CACHE_TTL_HOURS", 12, 3_600_000),
};

/** Nome del modello di embedding in uso: salvato nella collection per evitare indici incoerenti. */
export const embeddingModelId =
  config.embeddingProvider === "voyage" ? `voyage:${config.voyageModel}` : `local:${config.localEmbeddingModel}`;
