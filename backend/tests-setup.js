// Caricato prima dei test: valori finti, così nessun test può chiamare i servizi veri.
process.env.ANTHROPIC_API_KEY = "chiave-finta-per-i-test";
process.env.ANTHROPIC_BASE_URL = "http://127.0.0.1:9";
process.env.DATA_AGENT_URL = "http://127.0.0.1:9";
process.env.LOG_LEVEL = "error";
