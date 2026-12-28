"""Microservizio di analisi dati (FastAPI + agente pandas in sandbox Docker).

Avvio (dalla cartella data_agent, con l'ambiente virtuale attivo e Docker in esecuzione):
    python -m uvicorn app:app --port 8001

Endpoint:
    POST /analyze  {"question": "...", "chart": true}  ->  {"summary": "...", "charts": ["chart_xxx.png"], "code": [...]}
    GET  /health
    GET  /version  impronta dei dati caricati: il backend la usa per svuotare la cache quando cambiano
    GET  /metrics  grafici presenti ed eliminati
"""

import asyncio
import logging
import os
import sqlite3
import time
import uuid
from contextlib import asynccontextmanager
from pathlib import Path

import anthropic
from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field

import sandbox
from agent import COMPLETATA, LIMITE_PASSAGGI, RIFIUTATA, TEMPO_SCADUTO, TRONCATA
from agent import build_prompt, run_analysis
from cleaning import carica_e_pulisci, impronta
from grafici import MetricheGrafici, elimina_vecchi
from logs import configura_log, evento, imposta_richiesta

ROOT_DIR = Path(__file__).resolve().parent.parent
load_dotenv(ROOT_DIR / ".env")

if not os.getenv("ANTHROPIC_API_KEY"):
    raise RuntimeError(
        "Variabile ANTHROPIC_API_KEY mancante: controlla il file .env nella root del progetto."
    )

DATASET_PATH = ROOT_DIR / os.getenv("DATASET_PATH", "data/sinistri_penisola.csv")
CHARTS_DIR = Path(__file__).resolve().parent / "charts"
CHARTS_DIR.mkdir(exist_ok=True)
CHARTS_TTL_HOURS = float(os.getenv("CHARTS_TTL_HOURS") or 24)
if not CHARTS_TTL_HOURS > 0:
    raise ValueError("CHARTS_TTL_HOURS deve essere maggiore di 0.")
PULIZIA_OGNI_S = 60 * 60

configura_log(os.getenv("LOG_LEVEL", "info"), os.getenv("LOG_FORMAT", "json"))
log = logging.getLogger(__name__)

# Il CSV viene letto e pulito UNA volta, all'avvio: l'agente lavora sul dataframe già pulito.
DF, REPORT_PULIZIA = carica_e_pulisci(DATASET_PATH)
DATI_SANDBOX = sandbox.prepara_dati(DF)
VERSIONE_DATI = impronta(DF, REPORT_PULIZIA)
# Fuori da charts/, che il backend rende pubblica
METRICHE = MetricheGrafici(ROOT_DIR / (os.getenv("METRICS_DB_PATH") or "data_agent/stato/metriche.db"))
evento(
    log,
    logging.INFO,
    "dataset_pulito",
    file=DATASET_PATH.name,
    righeIniziali=REPORT_PULIZIA.righe_iniziali,
    righe=len(DF),
    versione=VERSIONE_DATI,
    interventi={i["regola"] + ":" + i["colonna"]: i["righe"] for i in REPORT_PULIZIA.interventi if i["righe"]},
)

SANDBOX_ASSENTE = (
    "Ambiente isolato non disponibile: avvia Docker e costruisci l'immagine con "
    "'docker build -t penisola-sandbox:1 data_agent/sandbox_image'."
)
if not sandbox.disponibile(timeout=15):
    evento(log, logging.WARNING, "sandbox_assente", nota=SANDBOX_ASSENTE)

# Messaggi per l'orchestratore quando l'analisi non arriva in fondo
ESITI_INCOMPLETI = {
    LIMITE_PASSAGGI: "Analisi interrotta: raggiunto il limite di passaggi senza un risultato finale. "
    "Semplifica la richiesta (meno dimensioni o un sottoinsieme dei dati).",
    TEMPO_SCADUTO: "Analisi interrotta: superato il tempo massimo. Semplifica la richiesta.",
    TRONCATA: "Analisi interrotta: risposta troppo lunga. Chiedi meno misure o meno raggruppamenti.",
    RIFIUTATA: "Il modello ha rifiutato la richiesta di analisi. Non riprovare con la stessa richiesta.",
}


async def pulizia_periodica():
    """Elimina i grafici scaduti all'avvio e poi ogni ora, finché il servizio è acceso."""
    while True:
        giro = await run_in_threadpool(elimina_vecchi, CHARTS_DIR, CHARTS_TTL_HOURS)
        await run_in_threadpool(METRICHE.registra, giro)
        evento(
            log,
            logging.INFO,
            "pulizia_grafici",
            eliminati=giro.eliminati,
            byteLiberati=giro.byte_liberati,
            falliti=giro.falliti,
            oltreOre=CHARTS_TTL_HOURS,
        )
        await asyncio.sleep(PULIZIA_OGNI_S)


@asynccontextmanager
async def ciclo_di_vita(_app: FastAPI):
    pulizia = asyncio.create_task(pulizia_periodica())
    yield
    pulizia.cancel()


app = FastAPI(title="Data agent - Sinistri Penisola Assicurazioni", lifespan=ciclo_di_vita)
# Tetto alle analisi contemporanee: ognuna occupa un container
POSTI = asyncio.Semaphore(int(os.getenv("DATA_AGENT_MAX_PARALLEL", "3")))


@app.middleware("http")
async def traccia_richiesta(request: Request, call_next):
    """Riprende l'ID assegnato dal backend, così una richiesta si segue in entrambi i log."""
    request_id = imposta_richiesta(request.headers.get("X-Request-ID"))
    inizio = time.perf_counter()
    response = await call_next(request)
    response.headers["X-Request-ID"] = request_id
    evento(
        log,
        logging.DEBUG if request.url.path in ("/health", "/version", "/metrics") else logging.INFO,
        "richiesta",
        metodo=request.method,
        percorso=request.url.path,
        stato=response.status_code,
        ms=round((time.perf_counter() - inizio) * 1000),
    )
    return response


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


@app.get("/version")
async def version():
    """Senza controlli su Docker, a differenza di /health: il backend la chiede a ogni prima domanda."""
    return {"dati": VERSIONE_DATI}


@app.get("/metrics")
def metrics():
    try:
        return {"grafici": METRICHE.leggi(CHARTS_DIR)}
    except (sqlite3.Error, OSError) as exc:
        evento(log, logging.ERROR, "metriche_non_leggibili", motivo=str(exc))
        raise HTTPException(status_code=503, detail="Metriche non disponibili: vedi il log del servizio.") from exc


@app.post("/analyze", response_model=AnalyzeResponse)
async def analyze(req: AnalyzeRequest):
    evento(log, logging.DEBUG, "domanda", testo=req.question, grafico=req.chart)
    prompt = build_prompt(DF, req.chart, REPORT_PULIZIA.come_testo())
    try:
        # l'agente è sincrono: lo eseguiamo in un thread per non bloccare il server
        async with POSTI:
            risultato = await run_in_threadpool(run_analysis, DATI_SANDBOX, prompt, req.question)
    except sandbox.SandboxNonDisponibile as exc:
        evento(log, logging.ERROR, "sandbox_non_disponibile", motivo=str(exc))
        raise HTTPException(status_code=503, detail=SANDBOX_ASSENTE) from exc
    except anthropic.APIError as exc:
        log.exception("errore_api_claude")
        raise HTTPException(
            status_code=503,
            detail="Il modello di analisi non è raggiungibile o è sovraccarico: riprova più tardi.",
        ) from exc
    except Exception as exc:  # noqa: BLE001
        # il dettaglio resta nel log: può contenere percorsi, configurazione o dati
        log.exception("errore_analisi")
        raise HTTPException(status_code=500, detail="Errore interno durante l'analisi.") from exc

    if risultato.esito != COMPLETATA:
        evento(log, logging.WARNING, "analisi", esito=risultato.esito, passaggi=len(risultato.codice))
        raise HTTPException(status_code=422, detail=ESITI_INCOMPLETI[risultato.esito])

    charts = []
    if risultato.grafico:
        nome = f"chart_{uuid.uuid4().hex[:12]}.png"
        (CHARTS_DIR / nome).write_bytes(risultato.grafico)
        charts.append(nome)
    evento(
        log, logging.INFO, "analisi", esito=risultato.esito, passaggi=len(risultato.codice), grafici=charts
    )
    return AnalyzeResponse(summary=risultato.testo, charts=charts, code=risultato.codice)
