"""Test dell'API con l'agente simulato: nessuna chiamata a Claude e nessun container."""

import re

import anthropic
import httpx
import pytest
from fastapi.testclient import TestClient

import agent
import app as servizio
from cleaning import impronta
from sandbox import SandboxNonDisponibile

PNG = b"\x89PNG\r\n\x1a\nprova"


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(servizio, "CHARTS_DIR", tmp_path)
    return TestClient(servizio.app)


def simula(monkeypatch, esito):
    """Sostituisce l'agente con una funzione che restituisce (o solleva) l'esito indicato."""
    ricevuto = {}

    def finto(dati, prompt, domanda):
        ricevuto.update(prompt=prompt, domanda=domanda)
        if isinstance(esito, Exception):
            raise esito
        return esito

    monkeypatch.setattr(servizio, "run_analysis", finto)
    return ricevuto


def chiedi(client):
    return client.post("/analyze", json={"question": "Quanti sinistri ci sono?"})


@pytest.mark.parametrize("pronta, codice", [(True, 200), (False, 503)])
def test_health_segue_la_sandbox(client, monkeypatch, pronta, codice):
    monkeypatch.setattr(servizio.sandbox, "disponibile", lambda: pronta)
    risposta = client.get("/health")
    assert risposta.status_code == codice
    assert risposta.json()["rows"] == 28_200


def test_version_non_dipende_da_docker(client, monkeypatch):
    monkeypatch.setattr(servizio.sandbox, "disponibile", lambda: pytest.fail("controllo lento e inutile"))
    versione = client.get("/version").json()["dati"]
    assert re.fullmatch("[0-9a-f]{16}", versione)
    assert versione == impronta(servizio.DF, servizio.REPORT_PULIZIA)


def test_analisi_riuscita_con_grafico(client, monkeypatch, tmp_path):
    ricevuto = simula(
        monkeypatch, agent.Risultato(agent.COMPLETATA, "Sintesi", ["print(1)"], PNG)
    )
    corpo = chiedi(client).json()
    assert corpo["summary"] == "Sintesi"
    assert (tmp_path / corpo["charts"][0]).read_bytes() == PNG
    # il prompt contiene il report di pulizia e i tipi delle colonne
    assert "duplicati esatti rimossi (254 righe)" in ricevuto["prompt"]
    assert "- data_denuncia: datetime64" in ricevuto["prompt"]


@pytest.mark.parametrize(
    "esito", [agent.LIMITE_PASSAGGI, agent.TEMPO_SCADUTO, agent.TRONCATA, agent.RIFIUTATA]
)
def test_analisi_incompleta(client, monkeypatch, tmp_path, esito):
    simula(monkeypatch, agent.Risultato(esito))
    assert chiedi(client).status_code == 422
    assert list(tmp_path.iterdir()) == []


def test_errore_interno_non_espone_dettagli(client, monkeypatch):
    simula(monkeypatch, RuntimeError(r"C:\segreto\percorso chiave=sk-123"))
    risposta = chiedi(client)
    assert risposta.status_code == 500
    assert "segreto" not in risposta.text and "sk-123" not in risposta.text


def test_docker_spento(client, monkeypatch):
    simula(monkeypatch, SandboxNonDisponibile("dettaglio tecnico"))
    risposta = chiedi(client)
    assert risposta.status_code == 503
    assert "Docker" in risposta.text and "dettaglio tecnico" not in risposta.text


def test_api_di_claude_non_raggiungibile(client, monkeypatch):
    richiesta = httpx.Request("POST", "https://api.anthropic.com")
    simula(monkeypatch, anthropic.APIConnectionError(request=richiesta))
    assert chiedi(client).status_code == 503


def test_domanda_troppo_corta_rifiutata(client):
    assert client.post("/analyze", json={"question": "a"}).status_code == 422
