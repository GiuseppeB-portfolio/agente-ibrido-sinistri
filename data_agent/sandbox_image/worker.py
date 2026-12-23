"""Interprete Python che gira DENTRO il container.

Protocollo: una riga JSON per richiesta su stdin, una riga JSON per risposta su stdout.
    {"op": "carica", "csv": "<csv gzip in base64>", "date": [...]}  -> {"ok": true}
    {"op": "esegui", "codice": "...", "secondi": 30}                -> {"ok": bool, "output": "..."}
    {"op": "grafico"}                                               -> {"ok": bool, "png": "<base64>"}
Le variabili restano disponibili tra un'esecuzione e l'altra. Quando stdin si chiude, il processo termina.
"""

import ast
import base64
import contextlib
import gzip
import io
import json
import os
import shutil
import signal
import sys
import traceback

import pandas as pd

GRAFICO = "/tmp/grafico.png"
MAX_OUTPUT = 10_000
MAX_PNG = 5_000_000


class TempoScaduto(BaseException):
    """Deriva da BaseException: un "except Exception" nel codice generato non la intercetta."""


def _scaduto(*_):
    raise TempoScaduto


def leggi_dati(csv_b64: str, colonne_data: list[str]) -> pd.DataFrame:
    testo = gzip.decompress(base64.b64decode(csv_b64)).decode("utf-8")
    # keep_default_na=False: la sigla "NA" è Napoli, non un valore mancante
    return pd.read_csv(
        io.StringIO(testo), keep_default_na=False, na_values=[""], parse_dates=colonne_data
    )


def esegui(codice: str, ambiente: dict, secondi: int) -> dict:
    uscita = io.StringIO()
    ok = True
    signal.signal(signal.SIGALRM, _scaduto)
    signal.alarm(secondi)
    try:
        with contextlib.redirect_stdout(uscita), contextlib.redirect_stderr(uscita):
            albero = ast.parse(codice)
            # come in un notebook: se l'ultima istruzione è un'espressione, se ne mostra il valore
            ultima = None
            if albero.body and isinstance(albero.body[-1], ast.Expr):
                ultima = ast.Expression(albero.body.pop().value)
            exec(compile(albero, "<analisi>", "exec"), ambiente)
            if ultima is not None:
                valore = eval(compile(ultima, "<analisi>", "eval"), ambiente)
                if valore is not None:
                    print(valore)
    except TempoScaduto:
        ok = False
        uscita.write(f"\nTempo scaduto: il codice ha superato {secondi} secondi.")
    except BaseException:  # noqa: BLE001 - anche SystemExit: il worker deve restare vivo
        ok = False
        uscita.write(traceback.format_exc(limit=-2))
    finally:
        signal.alarm(0)
    testo = uscita.getvalue()
    if len(testo) > MAX_OUTPUT:
        testo = testo[:MAX_OUTPUT] + "\n[output troncato: stampa meno righe]"
    return {"ok": ok, "output": testo}


def grafico() -> dict:
    if not os.path.isfile(GRAFICO) or os.path.getsize(GRAFICO) > MAX_PNG:
        return {"ok": False}
    with open(GRAFICO, "rb") as f:
        return {"ok": True, "png": base64.b64encode(f.read()).decode("ascii")}


def main() -> None:
    # Il canale delle risposte resta separato: ciò che il codice stampa non lo raggiunge per errore
    canale = os.fdopen(os.dup(1), "w", encoding="utf-8")
    os.dup2(os.open(os.devnull, os.O_WRONLY), 1)
    if os.path.isdir("/app/mpl"):
        shutil.copytree("/app/mpl", os.environ["MPLCONFIGDIR"], dirs_exist_ok=True)

    ambiente: dict = {"__name__": "__analisi__", "pd": pd}
    for riga in sys.stdin:
        richiesta = json.loads(riga)
        try:
            if richiesta["op"] == "carica":
                ambiente["df"] = leggi_dati(richiesta["csv"], richiesta["date"])
                risposta = {"ok": True}
            elif richiesta["op"] == "esegui":
                risposta = esegui(richiesta["codice"], ambiente, richiesta["secondi"])
            else:
                risposta = grafico()
        except Exception as exc:  # noqa: BLE001
            risposta = {"ok": False, "output": f"{type(exc).__name__}: {exc}"}
        canale.write(json.dumps(risposta) + "\n")
        canale.flush()


if __name__ == "__main__":
    main()
