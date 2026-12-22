"""Test del ciclo dell'agente con un modello simulato: nessuna chiamata a Claude."""

import pytest
from langchain_core.messages import AIMessage

import agent
from agent import _to_text, ciclo


class FintoModello:
    """Restituisce in ordine le risposte preparate e ricorda i messaggi ricevuti."""

    def __init__(self, *risposte):
        self.risposte = list(risposte)
        self.ricevuti = []

    def invoke(self, messaggi):
        self.ricevuti.append(list(messaggi))
        return self.risposte.pop(0) if len(self.risposte) > 1 else self.risposte[0]


def chiede(*blocchi, motivo="tool_use"):
    return AIMessage(
        content="",
        tool_calls=[
            {"name": "esegui_python", "args": {"codice": b}, "id": f"id{i}"}
            for i, b in enumerate(blocchi)
        ],
        response_metadata={"stop_reason": motivo},
    )


def risponde(testo, motivo="end_turn"):
    return AIMessage(content=testo, response_metadata={"stop_reason": motivo})


def avvia(modello, esegui=lambda c: (True, "42"), passaggi=5, secondi=60):
    return ciclo(modello, esegui, "istruzioni", "domanda", passaggi, secondi)


def test_esegue_il_codice_e_restituisce_la_sintesi():
    modello = FintoModello(chiede("print(42)"), risponde("Sono 42."))
    r = avvia(modello)
    assert (r.esito, r.testo, r.codice) == (agent.COMPLETATA, "Sono 42.", ["print(42)"])
    assert modello.ricevuti[1][-1].content == "42"


def test_errore_del_codice_torna_al_modello():
    modello = FintoModello(chiede("1/0"), risponde("Corretto."))
    r = avvia(modello, esegui=lambda c: (False, "ZeroDivisionError"))
    assert r.esito == agent.COMPLETATA
    assert modello.ricevuti[1][-1].status == "error"


def test_piu_chiamate_nello_stesso_turno_hanno_tutte_un_risultato():
    modello = FintoModello(chiede("a", "b"), risponde("Fatto."))
    avvia(modello)
    assert [m.tool_call_id for m in modello.ricevuti[1][-2:]] == ["id0", "id1"]


def test_limite_di_passaggi():
    r = avvia(FintoModello(chiede("x")), passaggi=3)
    assert r.esito == agent.LIMITE_PASSAGGI
    assert len(r.codice) == 3


def test_tempo_massimo():
    assert avvia(FintoModello(chiede("x")), secondi=-1).esito == agent.TEMPO_SCADUTO


def test_codice_troncato_non_viene_eseguito():
    eseguiti = []
    r = avvia(FintoModello(chiede("df.dr", motivo="max_tokens")), esegui=eseguiti.append)
    assert r.esito == agent.TRONCATA
    assert eseguiti == []


def test_risposta_troncata_non_passa_per_completa():
    assert avvia(FintoModello(risponde("Il totale è", "max_tokens"))).esito == agent.TRONCATA


def test_rifiuto():
    assert avvia(FintoModello(risponde("", "refusal"))).esito == agent.RIFIUTATA


@pytest.mark.parametrize(
    "contenuto, atteso",
    [
        ("testo", "testo"),
        ([{"type": "text", "text": "uno"}, {"type": "text", "text": "due"}], "uno\ndue"),
        ([{"type": "thinking", "thinking": "..."}, {"type": "text", "text": "solo questo"}], "solo questo"),
        (["a", "b"], "a\nb"),
        ([], ""),
    ],
)
def test_to_text(contenuto, atteso):
    assert _to_text(contenuto) == atteso
