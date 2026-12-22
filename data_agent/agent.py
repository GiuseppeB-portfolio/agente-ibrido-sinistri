"""Creazione ed esecuzione dell'agente pandas (LangChain)."""

import os
import logging
import warnings
from pathlib import Path

import pandas as pd
from langchain_anthropic import ChatAnthropic
from langchain_core.callbacks import UsageMetadataCallbackHandler

with warnings.catch_warnings():
    # langchain-experimental segnala di essere in dismissione: vedi README, sezione "Note tecniche"
    warnings.simplefilter("ignore", DeprecationWarning)
    from langchain_experimental.agents import create_pandas_dataframe_agent

from prompts import CHART_NO, CHART_YES, DATA_DICTIONARY, PREFIX_TEMPLATE


def build_llm() -> ChatAnthropic:
    kwargs = {
        "model": os.getenv("DATA_AGENT_MODEL")
        or os.getenv("CLAUDE_MODEL", "claude-sonnet-5-5"),
        "max_tokens": int(os.getenv("DATA_AGENT_MAX_TOKENS", "4096")),
        # la risposta arriva intera al backend: lo streaming token per token non serve
        "disable_streaming": True,
        # caching automatico dei prompt: riduce il costo dei passaggi successivi dell'agente
        "model_kwargs": {"cache_control": {"type": "ephemeral"}},
    }
    # Temperatura impostata solo se richiesta esplicitamente in .env
    if os.getenv("DATA_AGENT_TEMPERATURE"):
        kwargs["temperature"] = float(os.environ["DATA_AGENT_TEMPERATURE"])
    return ChatAnthropic(**kwargs)


def build_agent(
    df: pd.DataFrame, want_chart: bool, chart_path: Path, cleaning_report: str
):
    path = chart_path.as_posix()
    chart_instruction = (CHART_YES if want_chart else CHART_NO).format(path=path)
    prefix = PREFIX_TEMPLATE.format(
        data_dictionary=DATA_DICTIONARY,
        cleaning_report=cleaning_report,
        chart_instruction=chart_instruction,
    )
    return create_pandas_dataframe_agent(
        build_llm(),
        df,
        agent_type="tool-calling",
        prefix=prefix,
        number_of_head_rows=5,
        max_iterations=int(os.getenv("DATA_AGENT_MAX_ITERATIONS", "12")),
        return_intermediate_steps=True,
        verbose=os.getenv("DATA_AGENT_VERBOSE", "true").lower() == "true",
        # L'agente esegue codice Python generato dall'LLM. Vedi README, sezione "Sicurezza".
        allow_dangerous_code=True,
    )


def _extract_code(step) -> str:
    action = step[0]
    tool_input = getattr(action, "tool_input", "")
    if isinstance(tool_input, dict):
        return str(tool_input.get("query", tool_input))
    return str(tool_input)


def _to_text(output) -> str:
    """L'output dell'agente può essere una stringa o una lista di blocchi di contenuto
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


log = logging.getLogger(__name__)


def _log_usage(usage_by_model: dict) -> None:
    """Stampa i token consumati dall'agente, con lo stesso formato del backend Node."""
    for modello, u in usage_by_model.items():
        d = u.get("input_token_details") or {}
        letta = d.get("cache_read") or 0
        scritta = (
            (d.get("cache_creation") or 0)
            + (d.get("ephemeral_5m_input_tokens") or 0)
            + (d.get("ephemeral_1h_input_tokens") or 0)
        )
        normali = (u.get("input_tokens") or 0) - letta - scritta
        log.info(
            "[token] data agent (%s) | input %d | cache scritta %d | cache letta %d | output %d",
            modello,
            normali,
            scritta,
            letta,
            u.get("output_tokens") or 0,
        )


def run_analysis(
    df: pd.DataFrame,
    question: str,
    want_chart: bool,
    chart_path: Path,
    cleaning_report: str,
) -> tuple[str, list[str]]:
    agent = build_agent(df, want_chart, chart_path, cleaning_report)
    usage_cb = UsageMetadataCallbackHandler()
    result = agent.invoke({"input": question}, config={"callbacks": [usage_cb]})
    _log_usage(usage_cb.usage_metadata)
    code = [_extract_code(s) for s in result.get("intermediate_steps", [])]
    return _to_text(result["output"]), code
