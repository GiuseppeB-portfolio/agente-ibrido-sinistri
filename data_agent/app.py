"""Microservizio di analisi dati (FastAPI + agente pandas di LangChain).

Avvio (dalla cartella data_agent, con l'ambiente virtuale attivo):
    uvicorn app:app --port 8001 --reload

Endpoint:
    POST /analyze  {"question": "...", "chart": true}  ->  {"summary": "...", "charts": ["chart_xxx.png"], "code": [...]}
    GET  /health
"""

import logging
import os
import uuid
from pathlib import Path

import matplotlib

matplotlib.use(
    "Agg"
)  # nessuna finestra grafica: i grafici vengono solo salvati su file

from dotenv import load_dotenv
from fastapi import FastAPI, HTTPException
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel, Field

from agent import run_analysis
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

# Il CSV viene letto e pulito UNA volta, all'avvio: l'agente lavora sul dataframe già pulito.
DF, REPORT_PULIZIA = carica_e_pulisci(DATASET_PATH)
log.info("Dataset caricato e pulito: %s (%d righe, %d colonne)", DATASET_PATH.name, *DF.shape)
log.info("Report di pulizia:\n%s", REPORT_PULIZIA.come_testo())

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
    return {"status": "ok", "dataset": DATASET_PATH.name, "rows": len(DF)}


@app.post("/analyze", response_model=AnalyzeResponse)
async def analyze(req: AnalyzeRequest):
    chart_name = f"chart_{uuid.uuid4().hex[:12]}.png"
    chart_path = CHARTS_DIR / chart_name
    log.info("Richiesta: %s (grafico: %s)", req.question, req.chart)
    try:
        # l'agente è sincrono: lo eseguiamo in un thread per non bloccare il server
        summary, code = await run_in_threadpool(
            run_analysis,
            DF.copy(),
            req.question,
            req.chart,
            chart_path,
            REPORT_PULIZIA.come_testo(),
        )
    except Exception as exc:  # noqa: BLE001
        log.exception("Errore durante l'analisi")
        raise HTTPException(
            status_code=500, detail=f"Errore durante l'analisi: {exc}"
        ) from exc

    # Se l'agente raggiunge il limite di passaggi, LangChain restituisce un messaggio di
    # interruzione al posto della sintesi: lo trattiamo come errore e scartiamo il grafico,
    # che deriva da un'analisi incompleta.
    if summary.strip().startswith("Agent stopped"):
        chart_path.unlink(missing_ok=True)
        log.warning(
            "Analisi interrotta al limite di passaggi (%d passaggi di codice)",
            len(code),
        )
        raise HTTPException(
            status_code=422,
            detail="Analisi interrotta: raggiunto il limite di passaggi senza un risultato finale. "
            "Semplifica la richiesta (meno dimensioni o un sottoinsieme dei dati).",
        )
    charts = [chart_name] if chart_path.exists() else []
    log.info(
        "Completata: %d passaggi di codice, grafici: %s", len(code), charts or "nessuno"
    )
    return AnalyzeResponse(summary=summary, charts=charts, code=code)
