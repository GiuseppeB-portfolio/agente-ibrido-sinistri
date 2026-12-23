"""Pulizia periodica dei grafici PNG, che altrimenti si accumulano su disco."""

import logging
import time
from pathlib import Path

from logs import evento

log = logging.getLogger(__name__)


def elimina_vecchi(cartella: Path, max_ore: float) -> int:
    """Elimina i grafici creati più di max_ore fa e restituisce quanti. Gli altri file non si toccano."""
    limite = time.time() - max_ore * 3600
    eliminati = 0
    for file in cartella.glob("chart_*.png"):
        try:
            if file.stat().st_mtime < limite:
                file.unlink()
                eliminati += 1
        except OSError as exc:
            # Per esempio aperto in un altro programma su Windows: si riprova al giro successivo
            evento(log, logging.WARNING, "grafico_non_eliminato", file=file.name, motivo=str(exc))
    return eliminati
