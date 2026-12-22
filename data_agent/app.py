"""Microservizio di analisi dati (FastAPI + agente pandas in sandbox Docker).

Avvio (dalla cartella data_agent, con l'ambiente virtuale attivo e Docker in esecuzione):
    python -m uvicorn app:app --port 8001

Endpoint:
    POST /analyze  {"question": "...", "chart": true}  ->  {"summary": "...", "charts": ["chart_xxx.png"], "code": [...]}
    GET  /health
"""

import logging
import os
import uuid
from pathlib import Path

import anthropic
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

import sandbox
from agent import COMPLETATA, LIMITE_PASSAGGI, RIFIUTATA, TEMPO_SCADUTO, TRONCATA
from agent import build_prompt, run_analysis
from cleaning import carica_e_pulisci

ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env")

if not os.getenv("ANTHROPIC_API_KEY"):
    raise RuntimeError(
        "Variabile ANTHROPIC_API_KEY mancante: controlla il file .env nella root del progetto."
    )

DATASET_PATH = ROOT_DIR / os.getenv("DATASET_PATH", "data/sinistri_penisola.csv")
CHARTS_DIR = Path(__file__).resolve().parent / "charts"
CHARTS_DIR.mkdir(exist_ok=True)

logging.basicConfig(level=logging.INFO, format="%(asctime)s [data_agent] %(message)s")
log = logging.getLogger(__name__)
if os.getenv("DATA_AGENT_VERBOSE", "true").lower() == "true":
    logging.getLogger("agent").setLevel(logging.DEBUG)  # codice eseguito e relativi output

# Il CSV viene letto e pulito UNA volta, all'avvio: l'agente lavora sul dataframe già pulito.
DF, REPORT_PULIZIA = carica_e_pulisci(DATASET_PATH)
DATI_SANDBOX = sandbox.prepara_dati(DF)
log.info("Dataset caricato e pulito: %s (%d righe, %d colonne)", DATASET_PATH.name, *DF.shape)
log.info("Report di pulizia:\n%s", REPORT_PULIZIA.come_testo())

SANDBOX_ASSENTE = (
    "Ambiente isolato non disponibile: avvia Docker e costruisci l'immagine con "
    "'docker build -t penisola-sandbox:1 data_agent/sandbox_image'."
)
if not sandbox.disponibile(timeout=15):
    log.warning(SANDBOX_ASSENTE)

# Messaggi per l'orchestratore quando l'analisi non arriva in fondo
ESITI_INCOMPLETI = {
    LIMITE_PASSAGGI: "Analisi interrotta: raggiunto il limite di passaggi senza un risultato finale. "
    "Semplifica la richiesta (meno dimensioni o un sottoinsieme dei dati).",
    TEMPO_SCADUTO: "Analisi interrotta: superato il tempo massimo. Semplifica la richiesta.",
    TRONCATA: "Analisi interrotta: risposta troppo lunga. Chiedi meno misure o meno raggruppamenti.",
    RIFIUTATA: "Il modello ha rifiutato la richiesta di analisi. Non riprovare con la stessa richiesta.",
}

app = FastAPI(title="Data agent - Sinistri Penisola Assicurazioni")


class AnalyzeRequest(BaseModel):
    question: str = Field(min_length=3, max_length=2000)
    chart: bool = False


class AnalyzeResponse(BaseModel):
    summary: str
    charts: list[str]
    code: list[str]


@app.get("/health")
def health():
    pronta = sandbox.disponibile()
    return JSONResponse(
        status_code=200 if pronta else 503,
        content={
            "status": "ok" if pronta else "sandbox non disponibile",
            "dataset": DATASET_PATH.name,
            "rows": len(DF),
        },
    )


@app.post("/analyze", response_model=AnalyzeResponse)
async def analyze(req: AnalyzeRequest):
    log.info("Richiesta: %s (grafico: %s)", req.question, req.chart)
    prompt = build_prompt(DF, req.chart, REPORT_PULIZIA.come_testo())
    try:
        # l'agente è sincrono: lo eseguiamo in un thread per non bloccare il server
        risultato = await run_in_threadpool(run_analysis, DATI_SANDBOX, prompt, req.question)
    except sandbox.SandboxNonDisponibile as exc:
        log.error("Sandbox non disponibile: %s", exc)
        raise HTTPException(status_code=503, detail=SANDBOX_ASSENTE) from exc
    except anthropic.APIError as exc:
        log.exception("Errore dell'API di Claude")
        raise HTTPException(
            status_code=503,
            detail="Il modello di analisi non è raggiungibile o è sovraccarico: riprova più tardi.",
        ) from exc
    except Exception as exc:  # noqa: BLE001
        # il dettaglio resta nel log: può contenere percorsi, configurazione o dati
        log.exception("Errore durante l'analisi")
        raise HTTPException(status_code=500, detail="Errore interno durante l'analisi.") from exc

    if risultato.esito != COMPLETATA:
        log.warning("Analisi non completata: %s (%d passaggi)", risultato.esito, len(risultato.codice))
        raise HTTPException(status_code=422, detail=ESITI_INCOMPLETI[risultato.esito])

    charts = []
    if risultato.grafico:
        nome = f"chart_{uuid.uuid4().hex[:12]}.png"
        (CHARTS_DIR / nome).write_bytes(risultato.grafico)
        charts.append(nome)
    log.info(
        "Completata: %d passaggi di codice, grafici: %s", len(risultato.codice), charts or "nessuno"
    )
    return AnalyzeResponse(summary=risultato.testo, charts=charts, code=risultato.codice)
