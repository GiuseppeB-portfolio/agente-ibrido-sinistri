"""Test della pipeline di pulizia. Non chiamano l'API: costo zero.

Prima parte: una regola alla volta, su dataframe minimi.
Seconda parte: dataset completo, confrontato con la versione pulita di riferimento.
"""

import copy
from pathlib import Path

import pandas as pd
import pytest

from cleaning import COLONNE_DATA, carica_e_pulisci, impronta, leggi_csv, pulisci

DATI = Path(__file__).resolve().parents[2] / "data"

RIGA = {
    "id_sinistro": "SIN-2024-000001", "data_accadimento": "2024-03-01", "data_denuncia": "2024-03-03",
    "data_chiusura": "2024-04-02", "regione": "Lazio", "provincia": "RM", "ramo": "Auto",
    "garanzia": "Kasko", "tipo_danno": "Cose", "canale_denuncia": "App", "stato": "Liquidato",
    "franchigia": 500, "importo_riservato": "2000.0", "importo_liquidato": "1500.0",
    "giorni_da_inizio_polizza": 400, "flag_antifrode": "0",
}


def pulisci_riga(**modifiche):
    df, report = pulisci(pd.DataFrame([RIGA | modifiche]))
    return df.iloc[0], report


# --- Una regola alla volta --------------------------------------------------------------
def test_riga_corretta_resta_invariata():
    riga, report = pulisci_riga()
    assert riga["importo_liquidato"] == 1500.0
    assert riga["data_denuncia"] == pd.Timestamp("2024-03-03")
    assert all(i["righe"] == 0 for i in report.interventi)


def test_duplicati_esatti_rimossi():
    df, report = pulisci(pd.DataFrame([RIGA, RIGA]))
    assert len(df) == 1
    assert report.righe("duplicati") == 1


def test_stesso_id_con_contenuti_diversi_blocca_la_pipeline():
    with pytest.raises(ValueError, match="id_sinistro"):
        pulisci(pd.DataFrame([RIGA, RIGA | {"stato": "Respinto"}]))


@pytest.mark.parametrize("scritta", ["03/04/2024", "2024/04/03", "2024-04-03"])
def test_formati_data_senza_invertire_giorno_e_mese(scritta):
    riga, _ = pulisci_riga(data_accadimento=scritta, data_denuncia="2024-04-05", data_chiusura="2024-05-05")
    assert riga["data_accadimento"] == pd.Timestamp(2024, 4, 3)


def test_date_incoerenti_rese_mancanti():
    riga, _ = pulisci_riga(data_chiusura="2024-03-02")
    assert pd.isna(riga["data_chiusura"])
    riga, _ = pulisci_riga(data_denuncia="2024-02-20")
    assert pd.isna(riga["data_denuncia"])
    assert riga["data_accadimento"] == pd.Timestamp("2024-03-01")


@pytest.mark.parametrize("scritta", ["NA", "na", " NA", "NA ", "Napoli", "napoli"])
def test_provincia_napoli(scritta):
    riga, _ = pulisci_riga(provincia=scritta, regione=None)
    assert riga["provincia"] == "NA"
    assert riga["regione"] == "Campania"


@pytest.mark.parametrize(
    "scritta, attesa",
    [("RCA", "RC Auto"), ("R.C. Auto", "RC Auto"), ("rc auto", "RC Auto"),
     ("CRISTALLI", "Cristalli"), ("Cristalli ", "Cristalli"),
     ("Ev. atmosferici", "Eventi atmosferici"), ("Danni acqua", "Danni da acqua")],
)
def test_garanzie(scritta, attesa):
    assert pulisci_riga(garanzia=scritta)[0]["garanzia"] == attesa


@pytest.mark.parametrize("scritta", ["liquidato", "LIQUIDATO", "Liquidato "])
def test_stato(scritta):
    assert pulisci_riga(stato=scritta)[0]["stato"] == "Liquidato"


def test_categoria_sconosciuta_non_viene_indovinata():
    with pytest.raises(ValueError, match="garanzia"):
        pulisci_riga(garanzia="Garanzia inventata")


@pytest.mark.parametrize("scritto, atteso", [("1.500,50", 1500.50), ("950,00", 950.0), ("1500.5", 1500.5)])
def test_importo_in_formato_italiano(scritto, atteso):
    assert pulisci_riga(importo_liquidato=scritto)[0]["importo_liquidato"] == atteso


def test_importo_non_numerico_blocca_la_pipeline():
    with pytest.raises(ValueError, match="importo_liquidato"):
        pulisci_riga(importo_liquidato="millecinquecento")


def test_importo_negativo():
    # coerente con la riserva: errore di segno, si corregge
    assert pulisci_riga(importo_liquidato="-1500")[0]["importo_liquidato"] == 1500
    # riserva assente: niente da confrontare, il valore diventa mancante
    riga, _ = pulisci_riga(importo_liquidato="-1500", importo_riservato=None)
    assert pd.isna(riga["importo_liquidato"])


def test_riserva_x100_corretta_con_il_liquidato():
    assert pulisci_riga(importo_riservato="200000")[0]["importo_riservato"] == 2000


@pytest.mark.parametrize("giorni", [-12, 99999])
def test_giorni_polizza_fuori_range(giorni):
    assert pd.isna(pulisci_riga(giorni_da_inizio_polizza=giorni)[0]["giorni_da_inizio_polizza"])


@pytest.mark.parametrize("scritto, atteso", [("Si", 1), ("No", 0), ("TRUE", 1), ("FALSE", 0), ("1", 1)])
def test_flag_antifrode(scritto, atteso):
    assert pulisci_riga(flag_antifrode=scritto)[0]["flag_antifrode"] == atteso


def test_mancanti_non_ricostruibili_restano_tali():
    assert pd.isna(pulisci_riga(canale_denuncia=None)[0]["canale_denuncia"])
    riga, report = pulisci_riga(importo_liquidato=None)
    assert pd.isna(riga["importo_liquidato"])
    assert report.righe("liquidato_senza_importo") == 1


def test_il_dataframe_in_ingresso_non_viene_modificato():
    grezzo = pd.DataFrame([RIGA | {"provincia": "roma"}])
    copia = grezzo.copy()
    pulisci(grezzo)
    pd.testing.assert_frame_equal(grezzo, copia)


# --- Dataset completo ---------------------------------------------------------------------
@pytest.fixture(scope="module")
def completo():
    df, report = carica_e_pulisci(DATI / "sinistri_penisola.csv")
    atteso = leggi_csv(DATI / "validazione" / "sinistri_puliti.csv").set_index("id_sinistro")
    for col in COLONNE_DATA:
        atteso[col] = pd.to_datetime(atteso[col])
    return df.set_index("id_sinistro").loc[atteso.index], atteso, report


def test_righe_e_conteggi_noti(completo):
    df, _, report = completo
    assert len(df) == 28_200
    assert report.righe("duplicati") == 254
    assert df["regione"].value_counts()["Campania"] == 4_032


def test_confronto_con_il_riferimento(completo):
    """Ogni valore coincide con quello vero oppure è dichiarato mancante, mai sbagliato.

    Unica eccezione nota: una riserva x100 su un sinistro senza liquidato, che resta plausibile
    per la sua garanzia. Abbassare la soglia per intercettarla scarterebbe riserve vere.
    """
    df, atteso, _ = completo
    registro = leggi_csv(DATI / "validazione" / "anomalie_inserite.csv")
    sbagliati = {}
    for col in atteso.columns:
        uguali = (df[col] == atteso[col]) | (df[col].isna() & atteso[col].isna())
        sbagliati[col] = int((~uguali & df[col].notna()).sum())
        # nessun danno alle celle che non contenevano anomalie
        sporchi = set(registro.loc[registro["colonna"] == col, "id_sinistro"])
        assert set(df.index[~uguali]) <= sporchi, col
    assert sbagliati.pop("importo_riservato") <= 1
    assert not any(sbagliati.values()), sbagliati


def test_kpi1_roma(completo):
    """2026Q1 vale 44 e non 43: due pratiche hanno la data di chiusura corrotta e irrecuperabile."""
    df, _, _ = completo
    kpi = df[
        (df["stato"] == "Liquidato") & (df["centro_liquidazione"] == "Roma")
        & ~df["tipo_danno"].isin(["Lesioni lievi", "Lesioni gravi"])
    ]
    giorni = (kpi["data_chiusura"] - kpi["data_denuncia"]).dt.days
    mediane = giorni.groupby(kpi["data_denuncia"].dt.to_period("Q")).median()
    assert mediane["2025Q4"] == 45
    assert mediane["2026Q1"] == 44


def test_risultato_ripetibile():
    primo, _ = carica_e_pulisci(DATI / "sinistri_penisola.csv")
    secondo, _ = carica_e_pulisci(DATI / "sinistri_penisola.csv")
    pd.testing.assert_frame_equal(primo, secondo)


def test_impronta_cambia_con_i_dati_e_con_il_report(completo):
    df, _, report = completo
    prima = impronta(df, report)
    assert impronta(df.copy(), report) == prima
    modificato = df.copy()
    modificato.loc[modificato.index[0], "importo_riservato"] += 0.01
    assert impronta(modificato, report) != prima
    # stessi dati puliti ma anomalie diverse nel file: cambia la risposta sulla qualità dei dati
    altro = copy.deepcopy(report)
    altro.registra("prova", "stato", 1, "prova")
    assert impronta(df, altro) != prima
