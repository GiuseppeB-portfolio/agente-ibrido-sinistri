"""Pulizia periodica dei grafici PNG, che altrimenti si accumulano su disco, e relative metriche."""

import logging
import time
from dataclasses import dataclass, field
from datetime import datetime, timezone
from pathlib import Path

from logs import evento

log = logging.getLogger(__name__)

GRAFICI = "chart_*.png"


@dataclass
class Pulizia:
    """Esito di un giro di pulizia."""

    eliminati: int = 0
    byte_liberati: int = 0
    falliti: int = 0


def _adesso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z")


@dataclass
class MetricheGrafici:
    """Totali dall'avvio del servizio: stanno in memoria e ripartono da zero a ogni riavvio."""

    dal: str = field(default_factory=_adesso)
    totali: Pulizia = field(default_factory=Pulizia)
    ultima_pulizia: str | None = None

    def registra(self, giro: Pulizia) -> None:
        self.totali.eliminati += giro.eliminati
        self.totali.byte_liberati += giro.byte_liberati
        self.totali.falliti += giro.falliti
        self.ultima_pulizia = _adesso()

    def leggi(self, cartella: Path) -> dict:
        """Totali più la situazione attuale della cartella, letta dal disco."""
        presenti = byte_occupati = 0
        for file in cartella.glob(GRAFICI):
            try:
                byte_occupati += file.stat().st_size
                presenti += 1
            except OSError:
                pass  # eliminato nel frattempo
        return {
            "presenti": presenti,
            "byteOccupati": byte_occupati,
            "eliminati": self.totali.eliminati,
            "byteLiberati": self.totali.byte_liberati,
            "eliminazioniFallite": self.totali.falliti,
            "ultimaPulizia": self.ultima_pulizia,
            "totaliDal": self.dal,
        }


def elimina_vecchi(cartella: Path, max_ore: float) -> Pulizia:
    """Elimina i grafici creati più di max_ore fa. Gli altri file non si toccano."""
    limite = time.time() - max_ore * 3600
    giro = Pulizia()
    for file in cartella.glob(GRAFICI):
        try:
            stato = file.stat()
            if stato.st_mtime < limite:
                file.unlink()
                giro.eliminati += 1
                giro.byte_liberati += stato.st_size
        except OSError as exc:
            # Per esempio aperto in un altro programma su Windows: si riprova al giro successivo
            giro.falliti += 1
            evento(log, logging.WARNING, "grafico_non_eliminato", file=file.name, motivo=str(exc))
    return giro
