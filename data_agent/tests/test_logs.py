"""Test dei log strutturati e dell'ID della richiesta."""

import json
import logging

import pytest
from fastapi.testclient import TestClient

import agent
import app as servizio
import logs


@pytest.fixture
def righe(monkeypatch):
    """Raccoglie i log già formattati in JSON."""
    raccolte = []

    class Raccoglitore(logging.Handler):
        def emit(self, record):
            raccolte.append(json.loads(self.format(record)))

    gestore = Raccoglitore()
    gestore.setFormatter(logs.Formato("json"))
    logging.getLogger().addHandler(gestore)
    yield raccolte
    logging.getLogger().removeHandler(gestore)


def test_id_del_backend_in_tutti_i_log(righe, monkeypatch):
    def finta(dati, prompt, domanda):
        logs.evento(logging.getLogger("agent"), logging.INFO, "dal_thread")
        return agent.Risultato(agent.COMPLETATA, "ok")

    monkeypatch.setattr(servizio, "run_analysis", finta)
    risposta = TestClient(servizio.app).post(
        "/analyze", json={"question": "Domanda riservata"}, headers={"X-Request-ID": "abc-12345"}
    )
    assert risposta.headers["X-Request-ID"] == "abc-12345"
    nostre = [r for r in righe if r["evento"] in ("dal_thread", "analisi", "richiesta")]
    assert len(nostre) == 3
    assert {r["requestId"] for r in nostre} == {"abc-12345"}
    # a livello info il testo della domanda non compare
    assert "riservata" not in json.dumps(righe)


@pytest.mark.parametrize("ricevuto", [None, "", "corto", "a" * 65, 'x"\n{"livello":"error"}'])
def test_id_non_valido_sostituito(ricevuto):
    assert len(logs.imposta_richiesta(ricevuto)) == 36


def test_livello_e_formato_non_validi():
    with pytest.raises(ValueError, match="LOG_LEVEL"):
        logs.configura_log("tutto", "json")
    with pytest.raises(ValueError, match="LOG_FORMAT"):
        logs.configura_log("info", "xml")


def test_formato_testo():
    record = logging.LogRecord("x", logging.WARNING, "", 0, "prova", None, None)
    record.campi = {"ms": 12}
    riga = logs.Formato("testo").format(record)
    assert "WARN" in riga and riga.endswith("prova ms=12")
