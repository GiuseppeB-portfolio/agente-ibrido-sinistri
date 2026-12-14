# Agente AI ibrido per l'Ufficio Sinistri - Penisola Assicurazioni

Agente conversazionale che risponde da un'unica chat a due tipi di domande dell'Ufficio Sinistri:

- **domande sui documenti** (condizioni di polizza, procedure di liquidazione, regole antifrode, FAQ): RAG su **ChromaDB**;
- **domande sui dati** (andamenti, KPI, confronti, tempi di liquidazione): agente **pandas** in Python che pulisce il dataset, calcola e genera grafici.

Un orchestratore in **Node.js** usa il *tool use* di **Claude** (Anthropic), cioè il function calling secondo il paradigma ReAct, per decidere autonomamente quale strumento usare, o se usarli entrambi.

> **Nota:** Penisola Assicurazioni è una compagnia **fittizia**. Il dataset è **sintetico**, generato con uno script riproducibile e calibrato su ordini di grandezza realistici del mercato RC auto italiano (bollettini statistici IVASS).

---

## Architettura

```mermaid
flowchart LR
    U[Utente] --> FE[Frontend React<br/>Vite :5173]
    FE -->|POST /api/chat| BE[Backend Node.js<br/>Express :3001<br/>orchestratore LLM]
    BE -->|tool use| LLM[(Claude API)]
    BE -->|embedding| EMB[Modello locale<br/>o Voyage AI]
    BE -->|cerca_documenti| CH[(ChromaDB<br/>:8000)]
    BE -->|analizza_dati<br/>POST /analyze| DA[Data agent Python<br/>FastAPI :8001<br/>agente pandas]
    DA --> CSV[(sinistri_penisola.csv)]
    DA -->|PNG| CHARTS[data_agent/charts]
    BE -->|/charts statici| FE
```

| Componente | Tecnologia | Ruolo |
|---|---|---|
| `frontend/` | React 19 + Vite | Chat con memoria di sessione, indicatore di digitazione, rendering Markdown e grafici, badge degli strumenti usati |
| `backend/` | Node.js, Express, SDK Anthropic, client ChromaDB, transformers.js | Endpoint `/api/chat`, memoria conversazionale, ciclo ReAct con tool use, RAG con embedding |
| `data_agent/` | Python, FastAPI, LangChain (agente pandas + ChatAnthropic), matplotlib/seaborn | Pulizia e analisi del CSV, generazione grafici, sintesi testuale |
| ChromaDB | server locale (`chroma run`) | Archivio vettoriale della knowledge base |

## Struttura del progetto

```
claims-hybrid-agent/
├── frontend/                 # interfaccia React
│   └── src/
│       ├── App.jsx           # stato della chat e memoria di sessione
│       ├── api.js            # chiamate al backend
│       └── components/       # messaggi, input, indicatore, badge strumenti, stato servizi
├── backend/                  # orchestratore Node.js
│   └── src/
│       ├── server.js         # API Express: /api/chat, /api/reset, /api/health, /charts
│       ├── config.js         # lettura del file .env
│       ├── sessions.js       # memoria conversazionale per sessione
│       ├── agent/            # system prompt e ciclo ReAct (orchestrator.js)
│       ├── services/         # client Claude e calcolo degli embedding
│       ├── tools/            # definizione e implementazione dei tool
│       └── rag/              # chunking, ChromaDB, script di indicizzazione
├── data_agent/               # microservizio Python
│   ├── app.py                # API FastAPI: /analyze, /health
│   ├── agent.py              # creazione dell'agente pandas
│   ├── prompts.py            # dizionario dei dati e istruzioni di metodo
│   ├── charts/               # grafici generati (non versionati)
│   └── requirements.txt
├── data/
│   ├── sinistri_penisola.csv # dataset "sporco" usato dall'agente
│   ├── knowledge_base/       # documenti per la RAG (.md / .txt)
│   └── validazione/          # versione pulita e registro anomalie (solo per la verifica, NON per l'agente)
├── scripts/
│   └── generate_dataset.py   # generatore riproducibile del dataset
├── .env.example              # modello delle variabili d'ambiente
└── README.md
```

## Prerequisiti

- **Node.js** 22 LTS (minimo 20.19)
- **Python** 3.11 - 3.13
- Una **chiave API Anthropic** (Claude Platform)
- Facoltativa: una chiave **Voyage AI**, solo se scegli gli embedding Voyage invece di quelli locali

## Installazione

Tutti i comandi partono dalla cartella principale del progetto.

**1. Variabili d'ambiente**

```bash
cp .env.example .env        # Windows: copy .env.example .env
```

Apri `.env` e inserisci la tua `ANTHROPIC_API_KEY`. Il modello predefinito è `claude-sonnet-5-5`; si cambia con `CLAUDE_MODEL`.

> Se nel terminale hai già definito variabili come `ANTHROPIC_API_KEY` o `ANTHROPIC_BASE_URL`, queste hanno la precedenza sul file `.env`.

**2. Ambiente Python** (data agent e server ChromaDB)

```bash
python -m venv .venv
source .venv/bin/activate          # Windows: .venv\Scripts\activate
pip install -r data_agent/requirements.txt
```

**3. Dipendenze Node.js**

```bash
cd backend && npm install && cd ..
cd frontend && npm install && cd ..
```

**4. Dataset** (facoltativo: il CSV è già incluso)

```bash
python scripts/generate_dataset.py
```

## Avvio

Servono **quattro terminali**, avviati in questo ordine. Nei terminali Python attiva prima l'ambiente virtuale.

| # | Servizio | Comando | Porta |
|---|---|---|---|
| 1 | ChromaDB | `chroma run --path ./chroma_data --port 8000` | 8000 |
| 2 | Data agent | `cd data_agent && uvicorn app:app --port 8001` | 8001 |
| 3 | Backend | `cd backend && npm start` | 3001 |
| 4 | Frontend | `cd frontend && npm run dev` | 5173 |

Al primo avvio, e ogni volta che modifichi i documenti o il provider di embedding, indicizza la knowledge base (con ChromaDB già avviato). Con gli embedding locali, la prima esecuzione scarica il modello (circa 120 MB) e lo conserva in cache:

```bash
cd backend && npm run ingest
```

Poi apri **http://localhost:5173**. In alto a destra la chat mostra lo stato dei tre servizi.

## Come funziona l'orchestrazione

1. Il frontend invia il messaggio e l'identificativo di sessione a `POST /api/chat`.
2. Il backend recupera la cronologia della sessione e chiama Claude con due tool:
   - `cerca_documenti(query)`: embedding della domanda, ricerca semantica in ChromaDB, restituzione dei chunk con fonte e sezione;
   - `analizza_dati(domanda, grafico)`: inoltro al data agent Python, che restituisce sintesi e nome del grafico.
3. Claude decide quale tool usare (`stop_reason: tool_use`), il backend esegue i tool e restituisce i risultati (`tool_result`); il ciclo continua fino alla risposta finale o a `MAX_TOOL_ITERATIONS`. Per le domande che confrontano regole e dati usa entrambi.
4. La risposta finale, i grafici e l'elenco degli strumenti usati tornano al frontend, che li visualizza.

## Sicurezza

- **Credenziali:** nessuna chiave (Anthropic, Voyage) è scritta nel codice. Tutte le configurazioni sono lette da `.env`, escluso dal version control tramite `.gitignore`. Nel repository c'è solo `.env.example`, senza valori.
- **Esecuzione di codice generato:** l'agente pandas esegue codice Python prodotto dall'LLM (`allow_dangerous_code=True`, richiesto da LangChain). Mitigazioni adottate: il servizio gira solo in locale, l'agente lavora su una copia in memoria del dataset e non modifica il file. In un contesto di produzione andrebbe eseguito in un ambiente isolato (container senza rete e con filesystem in sola lettura).
- **CORS:** il backend accetta richieste solo dall'origine del frontend (`FRONTEND_ORIGIN`).

## Note tecniche

- **`langchain-experimental`**, il pacchetto che contiene l'agente pandas, è in fase di dismissione da parte di LangChain. Funziona con le versioni fissate in `requirements.txt`; in futuro l'alternativa è un agente con un tool di esecuzione Python implementato direttamente.
- **Memoria conversazionale:** è tenuta in memoria dal backend per sessione e si azzera al riavvio del server. Il pulsante "Nuova conversazione" apre una nuova sessione.
- **Modelli:** sono configurabili da `.env`. Si può usare un modello più economico per l'orchestratore (`CLAUDE_MODEL`) e uno più capace per il data agent (`DATA_AGENT_MODEL`), che deve scrivere codice pandas.
- **Embedding:** Anthropic non offre un proprio modello di embedding. Il progetto supporta un modello multilingue locale (`Xenova/multilingual-e5-small` con transformers.js: nessuna chiave, nessun costo, dati che restano sul computer) oppure Voyage AI, il fornitore indicato nella documentazione Anthropic. Il modello usato viene salvato nella collection: se si cambia provider senza reindicizzare, la ricerca segnala l'incoerenza.
- **Dimensione delle dipendenze:** il pacchetto per gli embedding locali include il runtime ONNX, quindi `backend/node_modules` occupa circa 600 MB.

## Dataset

`data/sinistri_penisola.csv`: circa 28.000 sinistri (rami Auto e Casa) avvenuti tra il 01/01/2023 e il 30/06/2026 in nove regioni: Lombardia, Veneto, Emilia-Romagna, Toscana, Lazio, Marche, Campania, Puglia, Calabria.

Il dataset contiene di proposito circa il 7% di righe con anomalie (duplicati, formati di data e importo incoerenti, categorie scritte in modi diversi, valori mancanti, valori fuori range), per verificare la capacità di pulizia dell'agente. Il registro completo è in `data/validazione/anomalie_inserite.csv`. Perimetro, ipotesi e andamenti inseriti sono documentati in `scripts/generate_dataset.py`.
