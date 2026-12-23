"""Test della pulizia periodica dei grafici."""

import os
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app as servizio
from grafici import elimina_vecchi


def crea(cartella, nome, ore_fa):
    file = cartella / nome
    file.write_bytes(b"x")
    quando = time.time() - ore_fa * 3600
    os.utime(file, (quando, quando))
    return file


def nomi(cartella):
    return {f.name for f in cartella.iterdir()}


def test_elimina_solo_i_grafici_scaduti(tmp_path):
    crea(tmp_path, "chart_vecchio.png", 25)
    crea(tmp_path, "chart_recente.png", 23)
    crea(tmp_path, ".gitkeep", 1000)
    crea(tmp_path, "altro.png", 1000)
    assert elimina_vecchi(tmp_path, 24) == 1
    assert nomi(tmp_path) == {"chart_recente.png", ".gitkeep", "altro.png"}


def test_un_file_bloccato_non_ferma_la_pulizia(tmp_path, monkeypatch):
    crea(tmp_path, "chart_bloccato.png", 48)
    crea(tmp_path, "chart_libero.png", 48)
    elimina = Path.unlink

    def finto(file, *args, **kwargs):
        if file.name == "chart_bloccato.png":
            raise PermissionError("file in uso")
        elimina(file, *args, **kwargs)

    monkeypatch.setattr(Path, "unlink", finto)
    assert elimina_vecchi(tmp_path, 24) == 1
    assert nomi(tmp_path) == {"chart_bloccato.png"}


def test_cartella_assente(tmp_path):
    assert elimina_vecchi(tmp_path / "manca", 24) == 0


@pytest.mark.parametrize("creato_dopo_avvio", [False, True])
def test_pulizia_all_avvio_e_poi_periodica(tmp_path, monkeypatch, creato_dopo_avvio):
    monkeypatch.setattr(servizio, "CHARTS_DIR", tmp_path)
    monkeypatch.setattr(servizio, "PULIZIA_OGNI_S", 0.02 if creato_dopo_avvio else 3600)
    if not creato_dopo_avvio:
        crea(tmp_path, "chart_vecchio.png", 48)
    with TestClient(servizio.app):
        if creato_dopo_avvio:
            time.sleep(0.1)  # il primo giro è già passato
            crea(tmp_path, "chart_vecchio.png", 48)
        scadenza = time.time() + 5
        while nomi(tmp_path) and time.time() < scadenza:
            time.sleep(0.01)
    assert nomi(tmp_path) == set()
