"""Log strutturati, con gli stessi campi del backend Node: livello, servizio, requestId, evento."""

import json
import logging
import re
import uuid
from contextvars import ContextVar
from datetime import datetime, timezone

LIVELLI = {
    "debug": logging.DEBUG,
    "info": logging.INFO,
    "warn": logging.WARNING,
    "error": logging.ERROR,
}
NOMI = {"WARNING": "warn", "CRITICAL": "error"}

_richiesta: ContextVar[str | None] = ContextVar("request_id", default=None)


def imposta_richiesta(ricevuto: str | None) -> str:
    """Usa l'ID del backend se ha una forma valida, altrimenti ne crea uno."""
    valido = ricevuto and re.fullmatch(r"[A-Za-z0-9-]{8,64}", ricevuto)
    request_id = ricevuto if valido else str(uuid.uuid4())
    _richiesta.set(request_id)
    return request_id


def evento(log: logging.Logger, livello: int, nome: str, **campi) -> None:
    log.log(livello, nome, extra={"campi": campi})


class Formato(logging.Formatter):
    def __init__(self, formato: str):
        super().__init__()
        self._json = formato == "json"

    def format(self, record: logging.LogRecord) -> str:
        ora = datetime.fromtimestamp(record.created, timezone.utc)
        voce = {
            "ts": ora.isoformat(timespec="milliseconds").replace("+00:00", "Z"),
            "livello": NOMI.get(record.levelname, record.levelname.lower()),
            "servizio": "data_agent",
            "requestId": _richiesta.get(),
            "evento": record.getMessage(),
            **getattr(record, "campi", {}),
        }
        if record.exc_info:
            voce["errore"] = self.formatException(record.exc_info)
        if self._json:
            return json.dumps({k: v for k, v in voce.items() if v is not None}, ensure_ascii=False, default=str)
        testa = [voce.pop(k) for k in ("ts", "livello", "servizio", "requestId", "evento")]
        dettagli = " ".join(f"{k}={v}" for k, v in voce.items())
        ident = f"{testa[3][:8]} " if testa[3] else ""
        return f"{testa[0][11:23]} {testa[1].upper():5} [{testa[2]}] {ident}{testa[4]} {dettagli}".rstrip()


def configura_log(livello: str, formato: str) -> None:
    livello, formato = livello.lower() or "info", formato.lower() or "json"
    if livello not in LIVELLI:
        raise ValueError(f'LOG_LEVEL non valido: "{livello}". Valori ammessi: {", ".join(LIVELLI)}.')
    if formato not in ("json", "testo"):
        raise ValueError(f'LOG_FORMAT non valido: "{formato}". Valori ammessi: json, testo.')
    gestore = logging.StreamHandler()
    gestore.setFormatter(Formato(formato))
    logging.basicConfig(level=LIVELLI[livello], handlers=[gestore], force=True)
    # Anche uvicorn scrive nello stesso formato; il suo log degli accessi è sostituito dall'evento "richiesta"
    for nome in ("uvicorn", "uvicorn.error", "uvicorn.access"):
        logging.getLogger(nome).handlers.clear()
        logging.getLogger(nome).propagate = True
    for nome in ("uvicorn.access", "httpx", "httpx2", "httpcore", "httpcore2", "anthropic"):
        logging.getLogger(nome).setLevel(logging.WARNING)
