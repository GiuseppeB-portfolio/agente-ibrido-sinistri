"""Test dell'API con l'agente simulato: nessuna chiamata a Claude."""

import pytest
from fastapi.testclient import TestClient

import app as servizio
from agent import build_agent


@pytest.fixture
def client():
    return TestClient(servizio.app)


def test_health(client):
    risposta = client.get("/health").json()
    assert risposta["status"] == "ok"
    assert risposta["rows"] == 28_200


def test_agente_riceve_dati_puliti_e_report(client, monkeypatch):
    ricevuto = {}

    def finto(df, question, want_chart, chart_path, cleaning_report):
        ricevuto.update(df=df, report=cleaning_report)
        return "Sintesi di prova", ["print(1)"]

    monkeypatch.setattr(servizio, "run_analysis", finto)
    risposta = client.post("/analyze", json={"question": "Quanti sinistri ci sono?"})
    assert risposta.status_code == 200
    assert risposta.json() == {"summary": "Sintesi di prova", "charts": [], "code": ["print(1)"]}
    assert not ricevuto["df"]["id_sinistro"].duplicated().any()
    assert "duplicati esatti rimossi (254 righe)" in ricevuto["report"]


def test_domanda_troppo_corta_rifiutata(client):
    assert client.post("/analyze", json={"question": "a"}).status_code == 422


def test_il_prompt_si_costruisce(tmp_path):
    report = servizio.REPORT_PULIZIA.come_testo()
    agente = build_agent(servizio.DF.head(20), True, tmp_path / "g.png", report)
    assert agente is not None
