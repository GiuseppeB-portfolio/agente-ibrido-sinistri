"""Agente di analisi: Claude scrive codice pandas, la sandbox lo esegue, il ciclo si ripete.

Sostituisce create_pandas_dataframe_agent di langchain-experimental, pacchetto in dismissione che
eseguiva il codice nello stesso processo del servizio.
"""

import logging
import os
import time
from collections.abc import Callable
from dataclasses import dataclass, field

import pandas as pd
from langchain_anthropic import ChatAnthropic
from langchain_core.callbacks import UsageMetadataCallbackHandler
from langchain_core.messages import HumanMessage, SystemMessage, ToolMessage

from logs import evento
from prompts import CHART_NO, CHART_YES, DATA_DICTIONARY, PREFIX_TEMPLATE
from sandbox import Sandbox

log = logging.getLogger(__name__)

# Esiti possibili di un'analisi: sostituiscono il testo "Agent stopped..." di LangChain
COMPLETATA = "completata"
LIMITE_PASSAGGI = "limite_passaggi"
TEMPO_SCADUTO = "tempo_scaduto"
TRONCATA = "troncata"
RIFIUTATA = "rifiutata"

STRUMENTO = {
    "name": "esegui_python",
    "description": (
        "Esegue codice Python in un ambiente isolato, senza rete e senza accesso a file. "
        "Il dataframe `df` è già caricato; pandas, numpy, matplotlib e seaborn sono disponibili. "
        "Le variabili restano disponibili tra un'esecuzione e l'altra. "
        "Restituisce ciò che il codice stampa e il valore dell'ultima espressione."
    ),
    "input_schema": {
        "type": "object",
        "properties": {"codice": {"type": "string", "description": "Codice Python da eseguire."}},
        "required": ["codice"],
    },
}


@dataclass
class Risultato:
    esito: str
    testo: str = ""
    codice: list[str] = field(default_factory=list)
    grafico: bytes | None = None


def build_llm() -> ChatAnthropic:
    kwargs = {
        "model": os.getenv("DATA_AGENT_MODEL")
        or os.getenv("CLAUDE_MODEL", "claude-sonnet-5-5"),
        "max_tokens": int(os.getenv("DATA_AGENT_MAX_TOKENS", "4096")),
        # la risposta arriva intera al backend: lo streaming token per token non serve
        "disable_streaming": True,
        # tentativi con attesa crescente su 429, 5xx ed errori di rete: li gestisce l'SDK
        "max_retries": int(os.getenv("CLAUDE_MAX_RETRIES", "4")),
        # caching automatico dei prompt: riduce il costo dei passaggi successivi dell'agente
        "model_kwargs": {"cache_control": {"type": "ephemeral"}},
    }
    # Temperatura impostata solo se richiesta esplicitamente in .env
    if os.getenv("DATA_AGENT_TEMPERATURE"):
        kwargs["temperature"] = float(os.environ["DATA_AGENT_TEMPERATURE"])
    return ChatAnthropic(**kwargs)


def build_prompt(df: pd.DataFrame, want_chart: bool, cleaning_report: str) -> str:
    colonne = "\n".join(f"- {nome}: {tipo}" for nome, tipo in df.dtypes.items())
    return PREFIX_TEMPLATE.format(
        data_dictionary=DATA_DICTIONARY,
        cleaning_report=cleaning_report,
        columns=colonne,
        sample=df.head(3).to_csv(index=False),
        chart_instruction=CHART_YES if want_chart else CHART_NO,
    )


def _to_text(output) -> str:
    """Il contenuto di un messaggio può essere una stringa o una lista di blocchi
    (formato nativo Anthropic). Restituisce sempre il solo testo."""
    if isinstance(output, str):
        return output
    if isinstance(output, list):
        parti = []
        for blocco in output:
            if isinstance(blocco, str):
                parti.append(blocco)
            elif isinstance(blocco, dict) and blocco.get("type") == "text":
                parti.append(blocco.get("text", ""))
        return "\n".join(parti).strip()
    return str(output)


def _log_usage(usage_by_model: dict) -> None:
    """Registra i token consumati dall'agente, con gli stessi campi del backend Node."""
    for modello, u in usage_by_model.items():
        d = u.get("input_token_details") or {}
        letta = d.get("cache_read") or 0
        scritta = (
            (d.get("cache_creation") or 0)
            + (d.get("ephemeral_5m_input_tokens") or 0)
            + (d.get("ephemeral_1h_input_tokens") or 0)
        )
        normali = (u.get("input_tokens") or 0) - letta - scritta
        evento(
            log,
            logging.INFO,
            "token",
            modello=modello,
            input=normali,
            cacheScritta=scritta,
            cacheLetta=letta,
            output=u.get("output_tokens") or 0,
        )


def ciclo(
    modello,
    esegui: Callable[[str], tuple[bool, str]],
    prompt: str,
    domanda: str,
    max_passaggi: int,
    max_secondi: float,
) -> Risultato:
    """Ciclo ReAct: il modello chiede di eseguire codice finché non ha la risposta."""
    scadenza = time.monotonic() + max_secondi
    messaggi = [SystemMessage(prompt), HumanMessage(domanda)]
    codice: list[str] = []

    while True:
        risposta = modello.invoke(messaggi)
        motivo = risposta.response_metadata.get("stop_reason")
        if motivo == "refusal":
            return Risultato(RIFIUTATA, codice=codice)
        if motivo == "max_tokens":
            # testo o codice tagliati a metà: non si eseguono e non si presentano come completi
            return Risultato(TRONCATA, codice=codice)
        if not risposta.tool_calls:
            return Risultato(COMPLETATA, _to_text(risposta.content), codice)
        # Il controllo precede l'esecuzione: un risultato che il modello non leggerà non serve
        if len(codice) + len(risposta.tool_calls) > max_passaggi:
            return Risultato(LIMITE_PASSAGGI, codice=codice)

        messaggi.append(risposta)
        for chiamata in risposta.tool_calls:
            blocco = str(chiamata["args"].get("codice", ""))
            codice.append(blocco)
            ok, output = esegui(blocco)
            evento(log, logging.DEBUG, "esecuzione", ok=ok, codice=blocco, output=output)
            messaggi.append(
                ToolMessage(
                    content=output or "(nessun output: usa print)",
                    tool_call_id=chiamata["id"],
                    status="success" if ok else "error",
                )
            )
            if time.monotonic() > scadenza:
                return Risultato(TEMPO_SCADUTO, codice=codice)


def run_analysis(
    dati: dict, prompt: str, question: str, crea_sandbox=Sandbox
) -> Risultato:
    """Esegue un'analisi completa in una sandbox dedicata."""
    usage_cb = UsageMetadataCallbackHandler()
    modello = build_llm().bind_tools([STRUMENTO]).with_config(callbacks=[usage_cb])
    try:
        with crea_sandbox(dati) as sandbox:
            risultato = ciclo(
                modello,
                sandbox.esegui,
                prompt,
                question,
                max_passaggi=int(os.getenv("DATA_AGENT_MAX_ITERATIONS", "16")),
                max_secondi=float(os.getenv("DATA_AGENT_TIME_LIMIT_S", "150")),
            )
            if risultato.esito == COMPLETATA:
                # il grafico di un'analisi incompleta non va mostrato
                risultato.grafico = sandbox.grafico()
    finally:
        _log_usage(usage_cb.usage_metadata)
    return risultato
