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
| 2 | Data agent | `cd data_agent && python -m uvicorn app:app --port 8001` | 8001 |
| 3 | Backend | `cd backend && npm start` | 3001 |
| 4 | Frontend | `cd frontend && npm run dev` | 5173 |

> Per il data agent usa `python -m uvicorn` e non solo `uvicorn`: con l'ambiente virtuale attivo, `python` è quello del `.venv`, mentre il comando `uvicorn` da solo può partire con un'altra installazione di Python presente sul computer. Al primo avvio, e ogni volta che modifichi i documenti o il provider di embedding, indicizza la knowledge base (con ChromaDB già avviato). Con gli embedding locali, la prima esecuzione scarica il modello (circa 120 MB) e lo conserva in cache:

```bash
cd backend && npm run ingest
```
L'indicizzazione cancella e ricrea la collection, quindi si può rilanciare dopo ogni modifica ai documenti senza creare doppioni.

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

## Knowledge base: regole reali e scelte calibrate sul dataset

Il manuale `data/knowledge_base/manuale_ufficio_sinistri.md` è la base documentale della RAG. Per renderlo credibile, le regole che esistono davvero nella normativa italiana sono riportate così come sono; le regole aziendali, che per una compagnia fittizia vanno inventate, sono state scelte in modo coerente con il dataset sintetico. Alcune sono state **calibrate di proposito** per creare domande ibride (documenti + dati) con una risposta verificabile.

### Regole reali (normativa aggiornata a dicembre 2026)

| Tema | Regola | Fonte |
|---|---|---|
| Avviso del sinistro | Entro 3 giorni; perdita dell'indennizzo se il ritardo è doloso, riduzione se è colposo | Codice civile, artt. 1913 e 1915 |
| Termini RC Auto | Offerta o rifiuto motivato entro 30 giorni (danni a cose, CAI a doppia firma), 60 giorni (danni a cose), 90 giorni (lesioni); pagamento entro 15 giorni dall'accettazione | D.Lgs. 209/2005, art. 148 |
| Antifrode RC Auto | Consultazione dell'Archivio Integrato Antifrode (AIA) dell'IVASS | D.Lgs. 209/2005, art. 148, comma 2-bis |
| Risarcimento diretto | Il danneggiato si rivolge alla propria compagnia | D.Lgs. 209/2005, art. 149 |
| Reclami | Risposta entro 45 giorni, poi ricorso all'IVASS | Regolamento IVASS n. 24/2008 |
| Arbitro Assicurativo | Operativo dal 15 gennaio 2026, decisione non vincolante | Provvedimento IVASS n. 160/2025 |
| Prescrizione | 2 anni | Codice civile, art. 2952 |

### Regole aziendali inventate, coerenti con il dataset

- Garanzie, franchigie e motivi di rifiuto: coincidono esattamente con i valori usati da `scripts/generate_dataset.py`.
- Tre centri di liquidazione (Milano, Roma, Napoli) con 16, 12 e 12 liquidatori.
- Massimale annuo Cristalli di 2.500 euro, superiore al massimo liquidato nel dataset (circa 1.970 euro).

### Scelte calibrate di proposito sul dataset

| Regola del manuale | Perché è stata scelta così | Cosa permette di verificare |
|---|---|---|
| **KPI-1: tempo mediano di liquidazione dei sinistri senza lesioni ≤ 40 giorni**, per centro e trimestre | Sul dataset pulito tutti i centri stanno tra 33 e 39 giorni, tranne Roma nel 4° trimestre 2025 (45) e nel 1° trimestre 2026 (43), effetto del rallentamento inserito nel generatore | Domanda ibrida "Rispettiamo i tempi previsti dalla procedura?": la soglia viene dai documenti, il confronto dai dati |
| **Valore consolidato solo 6 mesi dopo la fine del trimestre** | Nel 2° trimestre 2026 la mediana scende a 25-27 giorni solo perché molti sinistri sono ancora aperti alla data di estrazione | Che l'agente non scambi un effetto di censura per un miglioramento; aggancio all'analisi Kaplan-Meier |
| **Indicatori antifrode: polizza da meno di 30 giorni, denuncia oltre 60 giorni dopo l'accadimento.** Gli indicatori attivano un controllo di primo livello del liquidatore; il flag si assegna solo se emergono elementi sospetti | Sono le due regole con cui il generatore alza la probabilità del flag antifrode, che resta probabilistico: tra i sinistri con almeno un indicatore è segnalato il 22,5%, contro il 2,4% degli altri | Domande ibride sulla frode; confronto con l'Isolation Forest |
| **Liquidazione rapida Cristalli via App entro 7 giorni** | Nel dataset i Cristalli denunciati via App si chiudono in circa 5,5 giorni contro 10 | Domande sull'efficacia del canale App |
| **Procedura eventi massivi, con l'esempio della grandinata del 19-25 luglio 2023** | È il picco inserito nel generatore per Lombardia e Veneto | Che l'agente colleghi il picco nei dati alla procedura |

Il valore di 40 giorni non viene da una norma: è un obiettivo interno scelto per separare in modo netto il periodo di rallentamento di Roma dal resto. I termini di legge dell'art. 148 riguardano solo l'RC Auto e misurano il tempo fino all'offerta, non fino al pagamento, per cui non sono confrontabili direttamente con il dataset.

### Incoerenze note tra manuale e dataset

- Il manuale prevede che un danno non superiore alla franchigia non venga indennizzato (pratica "Senza seguito"). Il generatore invece liquida un importo minimo di 50 euro anche in questi casi: nel dataset pulito sono **13 sinistri** (6 Kasko, 3 Danni da acqua, 3 Eventi atmosferici, 1 Atti vandalici). È un limite del generatore, lasciato così per non alterare la sequenza casuale che produce dataset e anomalie.
- Nel CSV la sigla `NA` indica la provincia di Napoli: va letta con `keep_default_na=False`, altrimenti pandas la interpreta come valore mancante (2.412 righe).
- Nel dataset 97 sinistri risultano denunciati **dopo la data di estrazione** (30/06/2026), cosa impossibile in un'estrazione reale. Il generatore calcola la data di denuncia aggiungendo un ritardo alla data di accadimento anche per i sinistri avvenuti a ridosso della fine del periodo. Nei test l'agente li ha individuati ed esclusi da solo nelle analisi basate sulla data di denuncia.
- **Risolta durante i test: il flag antifrode.** La prima versione del manuale (sezione 5.3) stabiliva che una pratica con almeno uno dei due indicatori principali "riceve il flag antifrode". I test hanno mostrato che nei dati è segnalato solo il 22,5% di queste pratiche. Il dataset è stato lasciato com'è ed è stato corretto il manuale (aggiornamento del 16 dicembre 2026): gli indicatori attivano un controllo di primo livello, e il flag viene assegnato solo se il controllo trova elementi sospetti. La sezione 5.2 è stata allineata di conseguenza. Dopo la correzione la knowledge base è stata indicizzata di nuovo.


