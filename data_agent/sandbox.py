"""Esecuzione isolata del codice generato dal modello, in un container Docker usa e getta.

Ogni analisi ha il suo container: senza rete, filesystem in sola lettura, utente senza privilegi,
limiti di memoria, CPU, processi e tempo. Nessuna cartella del computer è montata: i dati puliti
entrano da stdin e il grafico esce da stdout. Le variabili d'ambiente del servizio, chiave API
compresa, non vengono passate.

Se Docker non è disponibile il servizio risponde con un errore: non esiste un ripiego che esegua
il codice fuori dal container.
"""

import base64
import gzip
import json
import logging
import os
import queue
import subprocess
import threading
import uuid

import pandas as pd

from logs import evento

log = logging.getLogger(__name__)

FIRMA_PNG = b"\x89PNG\r\n\x1a\n"
# Tetto a ciò che si accetta dal container: il suo output non è affidabile
MAX_RISPOSTA = 8_000_000
SECONDI_AVVIO = 60


class SandboxNonDisponibile(RuntimeError):
    """Docker non risponde, l'immagine non esiste o il container non parte."""


class SandboxInterrotta(RuntimeError):
    """Il container è morto o non ha risposto in tempo durante un'esecuzione."""


def _immagine() -> str:
    return os.getenv("SANDBOX_IMAGE", "penisola-sandbox:1")


def comando_docker(nome: str) -> list[str]:
    memoria = os.getenv("SANDBOX_MEMORY", "1g")
    return [
        "docker", "run", "--rm", "--interactive", "--name", nome,
        "--pull", "never",
        "--network", "none",
        "--read-only",
        "--tmpfs", "/tmp:rw,noexec,nosuid,size=64m,mode=1777",
        "--user", "10001:10001",
        "--cap-drop", "ALL",
        "--security-opt", "no-new-privileges",
        "--memory", memoria, "--memory-swap", memoria,
        "--cpus", os.getenv("SANDBOX_CPUS", "1"),
        "--pids-limit", "64",
        "--log-driver", "none",
        _immagine(),
    ]  # fmt: skip


def disponibile(timeout: float = 2.0) -> bool:
    """True se Docker risponde e l'immagine della sandbox è stata costruita."""
    try:
        esito = subprocess.run(
            ["docker", "image", "inspect", _immagine()],
            stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=timeout, check=False,
        )  # fmt: skip
    except (OSError, subprocess.TimeoutExpired):
        return False
    return esito.returncode == 0


def prepara_dati(df: pd.DataFrame) -> dict:
    """Prepara una volta sola il messaggio con cui il dataframe entra nel container."""
    csv = df.to_csv(index=False).encode("utf-8")
    colonne_data = [c for c in df.columns if pd.api.types.is_datetime64_any_dtype(df[c])]
    return {
        "op": "carica",
        "csv": base64.b64encode(gzip.compress(csv)).decode("ascii"),
        "date": colonne_data,
    }


class Sandbox:
    """Sessione di esecuzione. Va usata con "with", così il container viene sempre chiuso."""

    def __init__(self, dati: dict, crea_comando=comando_docker):
        self._dati = dati
        self._crea_comando = crea_comando
        self._secondi = int(os.getenv("SANDBOX_EXEC_TIMEOUT_S", "30"))
        self._processo = None

    def __enter__(self):
        self._avvia()
        return self

    def __exit__(self, *_):
        self._chiudi()

    def esegui(self, codice: str) -> tuple[bool, str]:
        """Esegue un blocco di codice. Se il container cade, ne apre uno nuovo e lo segnala."""
        richiesta = {"op": "esegui", "codice": codice, "secondi": self._secondi}
        try:
            # il worker si ferma da solo; il margine serve se il codice blocca il suo timer
            risposta = self._chiedi(richiesta, self._secondi + 5)
        except SandboxInterrotta as exc:
            evento(log, logging.WARNING, "sandbox_riavviata", motivo=str(exc))
            self._chiudi()
            self._avvia()
            return False, (
                f"Esecuzione interrotta: {exc}. L'ambiente è stato riavviato: `df` è di nuovo "
                "disponibile, le altre variabili no. Usa meno memoria o un calcolo più semplice."
            )
        return bool(risposta.get("ok")), str(risposta.get("output", ""))

    def grafico(self) -> bytes | None:
        try:
            risposta = self._chiedi({"op": "grafico"}, 15)
            png = base64.b64decode(risposta["png"]) if risposta.get("ok") else b""
        except (SandboxInterrotta, KeyError, ValueError, TypeError):
            return None
        # il file finisce nel browser dell'utente: si accetta solo se è davvero un PNG
        return png if png.startswith(FIRMA_PNG) else None

    # --- Gestione del processo ---------------------------------------------------------
    def _avvia(self) -> None:
        self._nome = f"penisola-sandbox-{uuid.uuid4().hex[:12]}"
        try:
            self._processo = subprocess.Popen(
                self._crea_comando(self._nome),
                stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
            )  # fmt: skip
        except OSError as exc:
            raise SandboxNonDisponibile("comando docker non trovato") from exc
        self._risposte: queue.Queue = queue.Queue()
        threading.Thread(
            target=self._leggi, args=(self._processo.stdout, self._risposte), daemon=True
        ).start()
        try:
            esito = self._chiedi(self._dati, SECONDI_AVVIO)
        except SandboxInterrotta as exc:
            self._chiudi()
            raise SandboxNonDisponibile(f"il container non è partito ({exc})") from exc
        if not esito.get("ok"):
            self._chiudi()
            raise SandboxNonDisponibile("il container non ha caricato i dati")

    @staticmethod
    def _leggi(flusso, risposte: queue.Queue) -> None:
        """Legge le risposte in un thread, così l'attesa può avere una scadenza anche su Windows."""
        try:
            while riga := flusso.readline(MAX_RISPOSTA):
                risposte.put(riga)
        except (OSError, ValueError):
            pass
        risposte.put(None)  # fine del flusso: il container si è chiuso

    def _chiedi(self, richiesta: dict, secondi: float) -> dict:
        try:
            self._processo.stdin.write(json.dumps(richiesta).encode("utf-8") + b"\n")
            self._processo.stdin.flush()
        except (OSError, ValueError) as exc:
            raise SandboxInterrotta("il container si è chiuso") from exc
        try:
            riga = self._risposte.get(timeout=secondi)
        except queue.Empty as exc:
            raise SandboxInterrotta("tempo scaduto") from exc
        if riga is None:
            raise SandboxInterrotta("il container si è chiuso, forse per memoria esaurita")
        try:
            risposta = json.loads(riga)
        except ValueError as exc:
            raise SandboxInterrotta("risposta non valida") from exc
        if not isinstance(risposta, dict):
            raise SandboxInterrotta("risposta non valida")
        return risposta

    def _chiudi(self) -> None:
        processo, self._processo = self._processo, None
        if processo is None:
            return
        try:
            processo.stdin.close()  # fine dell'input: il worker termina e --rm elimina il container
        except OSError:
            pass
        try:
            processo.wait(timeout=3)
        except subprocess.TimeoutExpired:
            if self._crea_comando is comando_docker:
                # terminare il client docker non basta: il container continuerebbe a girare
                try:
                    subprocess.run(
                        ["docker", "kill", self._nome],
                        stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=15, check=False,
                    )  # fmt: skip
                except (OSError, subprocess.TimeoutExpired):
                    evento(log, logging.ERROR, "container_non_fermato", nome=self._nome)
            processo.kill()
            processo.wait(timeout=5)
