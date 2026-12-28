"""Test della pulizia periodica dei grafici."""

import os
import time
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

import app as servizio
from grafici import MetricheGrafici, Pulizia, elimina_vecchi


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
    assert elimina_vecchi(tmp_path, 24) == Pulizia(eliminati=1, byte_liberati=1)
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
    assert elimina_vecchi(tmp_path, 24) == Pulizia(eliminati=1, byte_liberati=1, falliti=1)
    assert nomi(tmp_path) == {"chart_bloccato.png"}


def test_cartella_assente(tmp_path):
    assert elimina_vecchi(tmp_path / "manca", 24) == Pulizia()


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


def test_metriche_sommano_i_giri_e_leggono_la_cartella(tmp_path):
    metriche = MetricheGrafici(tmp_path / "stato" / "metriche.db")
    prima = metriche.leggi(tmp_path / "manca")
    assert prima.pop("totaliDal").endswith("Z")
    assert prima == {
        "presenti": 0, "byteOccupati": 0, "eliminati": 0, "byteLiberati": 0,
        "eliminazioniFallite": 0, "ultimaPulizia": None,
    }  # fmt: skip
    metriche.registra(Pulizia(2, 300, 1))
    metriche.registra(Pulizia(1, 50, 0))
    crea(tmp_path, "chart_a.png", 1)
    crea(tmp_path, "altro.png", 1)
    dopo = metriche.leggi(tmp_path)
    assert (dopo["eliminati"], dopo["byteLiberati"], dopo["eliminazioniFallite"]) == (3, 350, 1)
    assert (dopo["presenti"], dopo["byteOccupati"]) == (1, 1)


def test_metrics_dopo_la_pulizia_all_avvio(tmp_path, monkeypatch):
    monkeypatch.setattr(servizio, "CHARTS_DIR", tmp_path)
    monkeypatch.setattr(servizio, "METRICHE", MetricheGrafici(tmp_path / "metriche.db"))
    crea(tmp_path, "chart_vecchio.png", 48)
    crea(tmp_path, "chart_recente.png", 1)
    with TestClient(servizio.app) as client:
        scadenza = time.time() + 5
        while not (grafici := client.get("/metrics").json()["grafici"])["ultimaPulizia"]:
            assert time.time() < scadenza
            time.sleep(0.01)
    assert (grafici["presenti"], grafici["eliminati"], grafici["byteLiberati"]) == (1, 1, 1)


def test_i_totali_sopravvivono_al_riavvio(tmp_path):
    file = tmp_path / "stato" / "metriche.db"
    MetricheGrafici(file).registra(Pulizia(2, 300, 1))
    prima = MetricheGrafici(file).leggi(tmp_path)
    riavviato = MetricheGrafici(file)
    assert riavviato.leggi(tmp_path) == prima  # anche totaliDal e ultimaPulizia
    riavviato.registra(Pulizia(1, 50, 0))
    dopo = MetricheGrafici(file).leggi(tmp_path)
    assert (dopo["eliminati"], dopo["byteLiberati"], dopo["eliminazioniFallite"]) == (3, 350, 1)
    assert dopo["totaliDal"] == prima["totaliDal"]


def test_scrittura_fallita_si_recupera_al_giro_dopo(tmp_path):
    ostacolo = tmp_path / "stato"
    ostacolo.write_text("un file al posto della cartella")
    metriche = MetricheGrafici(ostacolo / "metriche.db")
    metriche.registra(Pulizia(2, 300, 0))  # non solleva eccezioni: la pulizia deve continuare
    ostacolo.unlink()
    metriche.registra(Pulizia(1, 50, 0))
    metriche.registra(Pulizia(1, 50, 0))  # il recupero non viene contato due volte
    assert metriche.leggi(tmp_path)["eliminati"] == 4
    assert metriche.leggi(tmp_path)["byteLiberati"] == 400


def test_file_delle_metriche_danneggiato(tmp_path, monkeypatch):
    file = tmp_path / "metriche.db"
    file.write_bytes(b"non e un database" * 100)
    monkeypatch.setattr(servizio, "METRICHE", MetricheGrafici(file))
    risposta = TestClient(servizio.app).get("/metrics")
    assert risposta.status_code == 503
    assert str(tmp_path) not in risposta.text
    assert file.read_bytes().startswith(b"non e")  # non viene sovrascritto
