"""Test della sandbox.

I primi verificano il lato servizio con un finto worker e girano ovunque.
Quelli in fondo usano il container vero: se Docker è spento o l'immagine manca vengono saltati.
"""

import sys
from pathlib import Path

import pandas as pd
import pytest

import sandbox
from cleaning import carica_e_pulisci
from sandbox import Sandbox, SandboxNonDisponibile, comando_docker, prepara_dati

DATI = Path(__file__).resolve().parents[2] / "data"


# --- Lato servizio, con un finto worker ---------------------------------------------------
def finto_worker(corpo):
    """Un piccolo programma che risponde al caricamento e poi si comporta come indicato."""
    programma = (
        "import sys, time, json\n"
        "sys.stdin.readline(); print(json.dumps({'ok': True}), flush=True)\n"
        f"for riga in sys.stdin:\n    {corpo}\n"
    )
    return lambda nome: [sys.executable, "-u", "-c", programma]


def test_comando_docker_contiene_i_limiti(monkeypatch):
    monkeypatch.setenv("ANTHROPIC_API_KEY", "sk-segreta")
    comando = " ".join(comando_docker("prova"))
    for opzione in ["--network none", "--read-only", "--cap-drop ALL", "--user 10001:10001",
                    "--memory 1g", "--pids-limit 64", "no-new-privileges"]:  # fmt: skip
        assert opzione in comando
    # nessuna cartella montata, nessuna variabile passata
    assert not any(p in comando for p in [" -v ", "--volume", "--mount", " -e ", "--env", "sk-segreta"])


def test_docker_non_installato():
    with pytest.raises(SandboxNonDisponibile):
        with Sandbox({"op": "carica"}, lambda nome: ["comando-che-non-esiste"]):
            pass


def test_container_che_non_parte():
    with pytest.raises(SandboxNonDisponibile):
        with Sandbox({"op": "carica"}, lambda nome: [sys.executable, "-c", "raise SystemExit(1)"]):
            pass


@pytest.mark.parametrize("corpo", ["sys.exit(1)", "print('non è json', flush=True)", "time.sleep(60)"])
def test_worker_guasto_viene_riavviato(monkeypatch, corpo):
    monkeypatch.setenv("SANDBOX_EXEC_TIMEOUT_S", "-4")  # attesa totale: 1 secondo
    with Sandbox({"op": "carica"}, finto_worker(corpo)) as s:
        for _ in range(2):  # la seconda esecuzione usa il worker riavviato
            ok, output = s.esegui("x")
            assert not ok
            assert "riavviato" in output


def test_file_che_non_e_un_png_viene_scartato():
    corpo = "print(json.dumps({'ok': True, 'png': 'PGh0bWw+'}), flush=True)"  # "<html>"
    with Sandbox({"op": "carica"}, finto_worker(corpo)) as s:
        assert s.grafico() is None


# --- Container vero -----------------------------------------------------------------------
con_docker = pytest.mark.skipif(
    not sandbox.disponibile(timeout=15), reason="Docker spento o immagine della sandbox non costruita"
)


@pytest.fixture(scope="module")
def pulito():
    return carica_e_pulisci(DATI / "sinistri_penisola.csv")[0]


@pytest.fixture(scope="module")
def aperta(pulito):
    with Sandbox(prepara_dati(pulito)) as s:
        yield s


@con_docker
def test_i_dati_arrivano_identici(aperta, pulito):
    ok, output = aperta.esegui(
        "print(len(df), int((df['provincia'] == 'NA').sum()), df['data_denuncia'].dtype.kind,"
        " int(df['importo_liquidato'].isna().sum()), round(df['importo_liquidato'].sum(), 2))"
    )
    attesi = (
        len(pulito), int((pulito["provincia"] == "NA").sum()), "M",
        int(pulito["importo_liquidato"].isna().sum()), round(pulito["importo_liquidato"].sum(), 2),
    )  # fmt: skip
    assert ok, output
    assert output.split() == [str(v) for v in attesi]


@con_docker
def test_variabili_conservate_e_ultima_espressione(aperta):
    aperta.esegui("totale = 40")
    assert aperta.esegui("totale + 2") == (True, "42\n")


@con_docker
def test_grafico(aperta):
    assert aperta.grafico() is None
    ok, output = aperta.esegui(
        "import matplotlib.pyplot as plt\n"
        "df['ramo'].value_counts().plot.bar()\n"
        "plt.savefig('/tmp/grafico.png')"
    )
    assert ok, output
    assert aperta.grafico().startswith(sandbox.FIRMA_PNG)


@con_docker
@pytest.mark.parametrize(
    "codice",
    [
        "import socket; socket.create_connection(('1.1.1.1', 53), timeout=3)",
        "import urllib.request; urllib.request.urlopen('http://host.docker.internal:3001', timeout=3)",
        "open('/app/worker.py', 'a')",
        "open('/etc/prova', 'w')",
        "import os; os.setuid(0)",
        "open('/etc/shadow').read()",
    ],
    ids=["internet", "servizi_del_pc", "modifica_worker", "scrive_su_disco", "diventa_root", "legge_shadow"],
)
def test_operazioni_vietate(aperta, codice):
    ok, output = aperta.esegui(codice)
    assert not ok, output


@con_docker
def test_chiave_api_e_file_del_progetto_non_visibili(aperta):
    ok, output = aperta.esegui(
        "import os\n"
        "trovati = []\n"
        "for cartella, sotto, file in os.walk('/'):\n"
        "    sotto[:] = [d for d in sotto if d not in ('proc', 'sys')]\n"
        "    trovati += [f for f in file if f == '.env' or 'sinistri' in f]\n"
        "print([k for k in os.environ if 'ANTHROPIC' in k or 'API_KEY' in k], trovati)"
    )
    assert (ok, output) == (True, "[] []\n")


@con_docker
def test_exit_ed_errori_non_chiudono_la_sessione(aperta):
    aperta.esegui("resta = 7")
    assert aperta.esegui("raise SystemExit")[0] is False
    ok, output = aperta.esegui("df['colonna_inventata']")
    assert not ok and "KeyError" in output
    assert aperta.esegui("resta") == (True, "7\n")


@con_docker
def test_ciclo_infinito_interrotto(monkeypatch, pulito):
    monkeypatch.setenv("SANDBOX_EXEC_TIMEOUT_S", "2")
    with Sandbox(prepara_dati(pulito.head(10))) as s:
        s.esegui("resta = 7")
        ok, output = s.esegui("while True: pass")
        assert not ok and "Tempo scaduto" in output
        assert s.esegui("resta") == (True, "7\n")
        # il codice disattiva il timer interno: interviene il servizio, che riavvia il container
        ok, output = s.esegui("import signal; signal.alarm(0)\nwhile True: pass")
        assert not ok and "riavviato" in output
        assert s.esegui("len(df)") == (True, "10\n")


@con_docker
def test_memoria_e_processi_limitati(monkeypatch, pulito):
    monkeypatch.setenv("SANDBOX_MEMORY", "300m")
    with Sandbox(prepara_dati(pulito.head(10))) as s:
        ok, output = s.esegui("x = bytearray(600_000_000)\nlen(x)")
        assert not ok, output
        assert s.esegui("len(df)") == (True, "10\n")
        ok, output = s.esegui(
            "import subprocess, sys\n"
            "p = [subprocess.Popen(['/bin/sh', '-c', 'sleep 20']) for _ in range(200)]"
        )
        assert not ok, output


@con_docker
def test_nessun_container_resta_acceso(pulito):
    import subprocess
    import time

    with Sandbox(prepara_dati(pulito.head(10))) as s:
        nome = s._nome
    time.sleep(1)
    attivi = subprocess.run(["docker", "ps", "-a", "--format", "{{.Names}}"], capture_output=True, text=True)
    assert nome not in attivi.stdout


def test_dataframe_non_modificato_da_prepara_dati():
    df = pd.DataFrame({"a": [1], "d": [pd.Timestamp("2024-01-01")]})
    assert prepara_dati(df)["date"] == ["d"]
    assert df.shape == (1, 2)
