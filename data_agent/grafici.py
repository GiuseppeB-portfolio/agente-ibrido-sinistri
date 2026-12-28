"""Pulizia periodica dei grafici PNG, che altrimenti si accumulano su disco, e relative metriche."""

import logging
import sqlite3
import time
from contextlib import closing, contextmanager
from dataclasses import dataclass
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


SCHEMA = """
CREATE TABLE IF NOT EXISTS metriche_grafici (
    id INTEGER PRIMARY KEY CHECK (id = 1),  -- una sola riga: il file non cresce
    eliminati INTEGER NOT NULL DEFAULT 0,
    byte_liberati INTEGER NOT NULL DEFAULT 0,
    falliti INTEGER NOT NULL DEFAULT 0,
    ultima_pulizia TEXT,
    dal TEXT NOT NULL
)
"""


class MetricheGrafici:
    """Totali della pulizia, salvati in un file SQLite: sopravvivono al riavvio del servizio."""

    def __init__(self, percorso: Path):
        self._percorso = percorso
        self._da_salvare = Pulizia()  # giri che non è stato possibile scrivere: si riprova al successivo

    @contextmanager
    def _apri(self):
        """Connessione breve, chiusa a ogni uso. Le modifiche valgono tutte insieme o per niente."""
        self._percorso.parent.mkdir(parents=True, exist_ok=True)
        with closing(sqlite3.connect(self._percorso, timeout=5)) as db, db:
            db.execute(SCHEMA)
            db.execute("INSERT OR IGNORE INTO metriche_grafici (id, dal) VALUES (1, ?)", (_adesso(),))
            yield db

    def registra(self, giro: Pulizia) -> None:
        """Aggiunge un giro ai totali. Un errore di scrittura non ferma la pulizia: il giro resta in attesa."""
        attesa = self._da_salvare
        attesa.eliminati += giro.eliminati
        attesa.byte_liberati += giro.byte_liberati
        attesa.falliti += giro.falliti
        try:
            with self._apri() as db:
                db.execute(
                    "UPDATE metriche_grafici SET eliminati = eliminati + ?, byte_liberati = byte_liberati + ?,"
                    " falliti = falliti + ?, ultima_pulizia = ? WHERE id = 1",
                    (attesa.eliminati, attesa.byte_liberati, attesa.falliti, _adesso()),
                )
        except (sqlite3.Error, OSError) as exc:
            evento(log, logging.WARNING, "metriche_non_salvate", motivo=str(exc))
        else:
            self._da_salvare = Pulizia()

    def leggi(self, cartella: Path) -> dict:
        """Totali salvati più la situazione attuale della cartella, letta dal disco."""
        with self._apri() as db:
            eliminati, byte_liberati, falliti, ultima, dal = db.execute(
                "SELECT eliminati, byte_liberati, falliti, ultima_pulizia, dal FROM metriche_grafici"
            ).fetchone()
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
            "eliminati": eliminati,
            "byteLiberati": byte_liberati,
            "eliminazioniFallite": falliti,
            "ultimaPulizia": ultima,
            "totaliDal": dal,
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
