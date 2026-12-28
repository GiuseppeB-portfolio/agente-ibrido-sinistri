"""Percorso completo di POST /analyze con il container vero.

È simulata solo l'API di Claude, con un piccolo server HTTP: client, ciclo dell'agente, sandbox,
salvataggio del grafico e risposta sono quelli usati in produzione. Nessun costo.
"""

import json
import subprocess
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import pytest
from fastapi.testclient import TestClient

import app as servizio
import sandbox
from grafici import MetricheGrafici

pytestmark = pytest.mark.docker

CODICE_GRAFICO = """
import matplotlib.pyplot as plt
conteggi = df["macroarea"].value_counts()
conteggi.plot.bar()
plt.savefig("/tmp/grafico.png")
print(conteggi.to_dict())
"""


def esegui(codice):
    """Turno in cui Claude chiede di eseguire codice."""
    return lambda _: ("tool_use", {"type": "tool_use", "id": "t1", "name": "esegui_python", "input": {"codice": codice}})


def riferisci(richiesta):
    """Turno finale: Claude riporta ciò che ha letto dal container, così il test vede l'output vero."""
    risultato = richiesta["messages"][-1]["content"][0]
    assert risultato["type"] == "tool_result"
    contenuto = risultato["content"]
    testo = contenuto if isinstance(contenuto, str) else contenuto[0]["text"]
    return "end_turn", {"type": "text", "text": f"Risultato: {testo}"}


@pytest.fixture
def claude(monkeypatch):
    """Finta API di Claude: imposta(turni) decide le risposte, l'ultimo turno si ripete."""
    turni, richieste = [], []

    class Gestore(BaseHTTPRequestHandler):
        def do_POST(self):
            richiesta = json.loads(self.rfile.read(int(self.headers["Content-Length"])))
            richieste.append(richiesta)
            motivo, blocco = turni[min(len(richieste), len(turni)) - 1](richiesta)
            corpo = json.dumps({
                "id": "msg_finto", "type": "message", "role": "assistant", "model": richiesta["model"],
                "content": [blocco], "stop_reason": motivo, "stop_sequence": None,
                "usage": {"input_tokens": 1, "output_tokens": 1},
            }).encode()  # fmt: skip
            self.send_response(200)
            self.send_header("Content-Type", "application/json")
            self.send_header("Content-Length", str(len(corpo)))
            self.end_headers()
            self.wfile.write(corpo)

        def log_message(self, *_):
            pass

    server = ThreadingHTTPServer(("127.0.0.1", 0), Gestore)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    indirizzo = f"http://127.0.0.1:{server.server_port}"
    monkeypatch.setenv("ANTHROPIC_API_URL", indirizzo)
    monkeypatch.setenv("ANTHROPIC_BASE_URL", indirizzo)
    yield lambda *nuovi: turni.extend(nuovi) or richieste
    server.shutdown()
    server.server_close()


@pytest.fixture
def client(tmp_path, monkeypatch):
    monkeypatch.setattr(servizio, "CHARTS_DIR", tmp_path)
    monkeypatch.setattr(servizio, "METRICHE", MetricheGrafici(tmp_path / "stato" / "metriche.db"))
    return TestClient(servizio.app)


def container_attivi():
    comando = ["docker", "ps", "-a", "--filter", "name=penisola-sandbox-", "--format", "{{.Names}}"]
    return set(subprocess.run(comando, capture_output=True, text=True, check=True).stdout.split())


@pytest.fixture(autouse=True)
def nessun_container_residuo():
    prima = container_attivi()
    yield
    scadenza = time.time() + 10
    while (rimasti := container_attivi() - prima) and time.time() < scadenza:
        time.sleep(0.2)
    assert not rimasti


def test_health_con_docker_vero(client):
    assert client.get("/health").status_code == 200


def test_analisi_con_grafico(client, claude, tmp_path):
    richieste = claude(esegui(CODICE_GRAFICO), riferisci)
    risposta = client.post("/analyze", json={"question": "Sinistri per macroarea, con un grafico", "chart": True})
    assert risposta.status_code == 200, risposta.text
    corpo = risposta.json()

    # la sintesi contiene i numeri calcolati nel container, uguali a quelli del dataframe del servizio
    attesi = servizio.DF["macroarea"].value_counts().to_dict()
    assert corpo["summary"].strip() == f"Risultato: {attesi}"
    assert corpo["code"] == [CODICE_GRAFICO]
    assert [s["name"] for s in richieste[0]["tools"]] == ["esegui_python"]

    # il PNG è arrivato nella cartella dei grafici, intero
    [nome] = corpo["charts"]
    png = (tmp_path / nome).read_bytes()
    assert [f.name for f in tmp_path.glob("*.png")] == [nome]
    assert png.startswith(sandbox.FIRMA_PNG) and png.endswith(b"IEND\xaeB`\x82")
    assert client.get("/metrics").json()["grafici"]["presenti"] == 1


def test_codice_errato_poi_corretto(client, claude):
    richieste = claude(esegui("df['inesistente']"), esegui("print(len(df))"), riferisci)
    corpo = client.post("/analyze", json={"question": "Quanti sinistri ci sono?"}).json()
    assert corpo["summary"].strip() == f"Risultato: {len(servizio.DF)}"
    assert corpo["charts"] == []
    errore = richieste[1]["messages"][-1]["content"][0]
    assert errore["is_error"] and "KeyError" in json.dumps(errore)


def test_analisi_interrotta_non_lascia_grafici(client, claude, tmp_path, monkeypatch):
    monkeypatch.setenv("DATA_AGENT_MAX_ITERATIONS", "2")
    claude(esegui(CODICE_GRAFICO))  # non conclude mai: il grafico esiste solo dentro il container
    assert client.post("/analyze", json={"question": "Sinistri per macroarea", "chart": True}).status_code == 422
    assert list(tmp_path.glob("*.png")) == []
