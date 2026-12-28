"""Pipeline deterministica di pulizia del dataset sinistri.

Viene eseguita una sola volta, all'avvio del servizio: l'agente riceve il dataframe già pulito
e si occupa solo dell'analisi. Stesso file in ingresso, stesso risultato in uscita.

Principio seguito: un valore errato viene CORRETTO solo se il valore giusto si ricava con certezza
dal modo in cui è scritto o da un'altra colonna; altrimenti diventa mancante. Nessuna riga viene
eliminata, tranne i duplicati esatti. Ogni intervento è contato nel report.
"""

import hashlib
from dataclasses import dataclass, field
from pathlib import Path

import numpy as np
import pandas as pd

DATA_ESTRAZIONE = pd.Timestamp("2026-06-30")

# sigla -> (nome della provincia, regione)
PROVINCE = {
    "MI": ("Milano", "Lombardia"), "BG": ("Bergamo", "Lombardia"),
    "BS": ("Brescia", "Lombardia"), "VA": ("Varese", "Lombardia"),
    "VE": ("Venezia", "Veneto"), "VR": ("Verona", "Veneto"),
    "PD": ("Padova", "Veneto"), "TV": ("Treviso", "Veneto"),
    "BO": ("Bologna", "Emilia-Romagna"), "MO": ("Modena", "Emilia-Romagna"),
    "PR": ("Parma", "Emilia-Romagna"), "RA": ("Ravenna", "Emilia-Romagna"),
    "FI": ("Firenze", "Toscana"), "PI": ("Pisa", "Toscana"), "LI": ("Livorno", "Toscana"),
    "RM": ("Roma", "Lazio"), "LT": ("Latina", "Lazio"), "FR": ("Frosinone", "Lazio"),
    "AN": ("Ancona", "Marche"), "PU": ("Pesaro e Urbino", "Marche"), "MC": ("Macerata", "Marche"),
    "NA": ("Napoli", "Campania"), "SA": ("Salerno", "Campania"), "CE": ("Caserta", "Campania"),
    "BA": ("Bari", "Puglia"), "LE": ("Lecce", "Puglia"), "TA": ("Taranto", "Puglia"),
    "CS": ("Cosenza", "Calabria"), "RC": ("Reggio Calabria", "Calabria"),
    "CZ": ("Catanzaro", "Calabria"),
}

GARANZIE = [
    "RC Auto", "Cristalli", "Eventi atmosferici", "Furto e incendio", "Kasko", "Atti vandalici",
    "Danni da acqua", "Furto", "RC Famiglia", "Fenomeno elettrico", "Incendio",
]
# Abbreviazioni e varianti che non si risolvono ignorando maiuscole e spazi
ALIAS_GARANZIE = {
    "r.c. auto": "RC Auto",
    "rca": "RC Auto",
    "ev. atmosferici": "Eventi atmosferici",
    "danni acqua": "Danni da acqua",
    "danno da acqua": "Danni da acqua",
}
STATI = ["Aperto", "Liquidato", "Respinto", "Senza seguito"]
# Colonne che la pipeline non deve correggere: un valore diverso da questi non è previsto.
# Le colonne di testo finiscono nel prompt dell'agente: un testo libero sarebbe un canale per istruzioni malevole.
VALORI_AMMESSI = {
    "macroarea": {"Nord", "Centro", "Sud"},
    "regione": {regione for _, regione in PROVINCE.values()},
    "ramo": {"Auto", "Casa"},
    "tipo_danno": {"Solo cose", "Lesioni lievi", "Lesioni gravi", "Cose"},
    "canale_denuncia": {"Agenzia", "App", "Call center", "Email"},
    "centro_liquidazione": {"Milano", "Roma", "Napoli"},
    "motivo_rifiuto": {
        "Apparecchio con più di 10 anni", "Assenza di segni di effrazione", "Attività professionale esclusa",
        "Chiavi lasciate a bordo del veicolo", "Conducente non abilitato alla guida",
        "Danno a beni all'aperto non coperti", "Danno a familiari conviventi", "Danno da usura",
        "Danno non riconducibile a rottura accidentale", "Danno preesistente alla stipula",
        "Documentazione incompleta", "Dolo dell'assicurato", "Evento atmosferico non documentato",
        "Guida in stato di ebbrezza", "Infiltrazione lenta e graduale", "Mancata denuncia all'autorità",
        "Mancata manutenzione dell'impianto", "Massimale annuo esaurito",
        "Responsabilità esclusiva della controparte",
    },
}  # fmt: skip
FORMATI_CODICE = {
    "id_sinistro": r"SIN-\d{4}-\d{6}",
    "numero_polizza": r"(?:AU|CA)\d{7}",
    "liquidatore": r"LIQ-[A-Z]\d{2}",
    "franchigia": r"\d+(?:\.0)?",
}
FLAG = {"1": 1, "0": 0, "si": 1, "sì": 1, "no": 0, "true": 1, "false": 0}

FORMATI_DATA = ["%Y-%m-%d", "%d/%m/%Y", "%Y/%m/%d"]
COLONNE_DATA = ["data_accadimento", "data_denuncia", "data_chiusura"]
COLONNE_IMPORTO = ["importo_riservato", "importo_liquidato"]

# Oltre 50 anni di polizza il valore è un codice o un errore di digitazione
MAX_GIORNI_POLIZZA = 50 * 365
# Rapporto tra riserva e danno (liquidato + franchigia): vicino a 1 di norma, vicino a 100 se la riserva è scritta x100
RAPPORTO_X100 = (20, 500)
# Un importo negativo è un errore di segno se il suo valore assoluto è coerente con la riserva
RAPPORTO_COERENTE = (0.2, 5)
# Senza un liquidato di confronto: distanza (in scala logaritmica) dalla mediana del gruppo,
# espressa in deviazioni standard robuste
SOGLIA_FUORI_SCALA = 4.5


@dataclass
class ReportPulizia:
    """Conta gli interventi della pipeline, uno per regola."""

    righe_iniziali: int = 0
    righe_finali: int = 0
    interventi: list[dict] = field(default_factory=list)

    def registra(self, regola: str, colonna: str, righe, azione: str) -> None:
        self.interventi.append(
            {"regola": regola, "colonna": colonna, "righe": int(righe), "azione": azione}
        )

    def righe(self, regola: str) -> int:
        return sum(i["righe"] for i in self.interventi if i["regola"] == regola)

    def come_testo(self) -> str:
        """Riepilogo da inserire nel prompt dell'agente."""
        testa = f"Righe nel file: {self.righe_iniziali}. Righe dopo la pulizia: {self.righe_finali}."
        voci = [
            f"- {i['colonna']}: {i['azione']} ({i['righe']} righe)"
            for i in self.interventi
            if i["righe"] > 0
        ]
        return "\n".join([testa, *voci])


def impronta(df: pd.DataFrame, report: ReportPulizia) -> str:
    """Identifica ciò che l'agente vede: dati puliti e report. Cambia se cambiano il CSV o le regole di pulizia."""
    contenuto = df.to_csv(index=False) + report.come_testo()
    return hashlib.sha256(contenuto.encode("utf-8")).hexdigest()[:16]


def leggi_csv(path: str | Path) -> pd.DataFrame:
    """Legge il CSV grezzo.

    keep_default_na=False: altrimenti pandas legge la sigla "NA" (Napoli) come valore mancante.
    """
    return pd.read_csv(path, keep_default_na=False, na_values=[""], low_memory=False)


def carica_e_pulisci(path: str | Path) -> tuple[pd.DataFrame, ReportPulizia]:
    return pulisci(leggi_csv(path))


def pulisci(grezzo: pd.DataFrame) -> tuple[pd.DataFrame, ReportPulizia]:
    """Applica tutte le regole, in ordine, su una copia del dataframe."""
    report = ReportPulizia(righe_iniziali=len(grezzo))
    _controlla_valori(grezzo)
    df = grezzo.drop_duplicates().reset_index(drop=True)
    report.registra(
        "duplicati", "riga intera", len(grezzo) - len(df), "duplicati esatti rimossi"
    )
    if df["id_sinistro"].duplicated().any():
        raise ValueError("id_sinistro ripetuto con contenuti diversi: serve una verifica manuale.")

    _pulisci_categorie(df, report)
    _pulisci_date(df, report)
    _pulisci_importi(df, report)
    _pulisci_polizza_e_flag(df, report)
    _conta_mancanti(df, report)

    report.righe_finali = len(df)
    return df, report


# --- Valori ammessi --------------------------------------------------------------------
def _controlla_valori(df: pd.DataFrame) -> None:
    """Ferma il servizio davanti a colonne o valori non previsti. I mancanti sono ammessi.

    Le altre colonne (provincia, garanzia, stato, date, importi, flag) sono controllate dalle regole che le puliscono.
    """
    previste = {*VALORI_AMMESSI, *FORMATI_CODICE, *COLONNE_DATA, *COLONNE_IMPORTO,
                "provincia", "garanzia", "stato", "giorni_da_inizio_polizza", "flag_antifrode"}  # fmt: skip
    if ignote := [c for c in df.columns if c not in previste]:
        raise ValueError(f"Colonne non previste: {ignote[:5]}")
    for colonna in df.columns.intersection([*VALORI_AMMESSI, *FORMATI_CODICE]):
        valori = df[colonna].dropna().astype("string")
        if colonna in VALORI_AMMESSI:
            validi = valori.isin(VALORI_AMMESSI[colonna])
        else:
            validi = valori.str.fullmatch(FORMATI_CODICE[colonna])
        if not validi.all():
            raise ValueError(f"Valori non riconosciuti in '{colonna}': {sorted(valori[~validi].unique())[:5]}")


# --- Categorie ------------------------------------------------------------------------
def _chiave(colonna: pd.Series) -> pd.Series:
    """Forma di confronto: minuscolo, senza spazi superflui."""
    return colonna.astype("string").str.strip().str.replace(r"\s+", " ", regex=True).str.lower()


def _normalizza(df, report, colonna: str, mappa: dict[str, str]) -> None:
    originale = df[colonna].astype("string")
    pulita = _chiave(df[colonna]).map(mappa).astype("string")
    ignoti = originale[originale.notna() & pulita.isna()]
    if len(ignoti):
        # Un valore mai visto non va indovinato né scartato in silenzio
        esempi = sorted(ignoti.unique())[:5]
        raise ValueError(f"Valori non riconosciuti in '{colonna}': {esempi}")
    cambiati = (originale != pulita).fillna(False).sum()
    df[colonna] = pulita.astype(object).where(pulita.notna(), np.nan)
    report.registra(f"{colonna}_normalizzata", colonna, cambiati, "grafie diverse ricondotte al valore standard")


def _pulisci_categorie(df: pd.DataFrame, report: ReportPulizia) -> None:
    province = {s.lower(): s for s in PROVINCE} | {n.lower(): s for s, (n, _) in PROVINCE.items()}
    _normalizza(df, report, "provincia", province)
    _normalizza(df, report, "garanzia", {g.lower(): g for g in GARANZIE} | ALIAS_GARANZIE)
    _normalizza(df, report, "stato", {s.lower(): s for s in STATI})

    manca = df["regione"].isna() & df["provincia"].notna()
    regioni = {s: r for s, (_, r) in PROVINCE.items()}
    df.loc[manca, "regione"] = df.loc[manca, "provincia"].map(regioni)
    report.registra("regione_ricostruita", "regione", manca.sum(), "mancante, ricostruita dalla provincia")


# --- Date -----------------------------------------------------------------------------
def _converti_data(colonna: pd.Series) -> tuple[pd.Series, int, int]:
    """Prova i formati espliciti uno alla volta: format="mixed" invertirebbe giorno e mese."""
    testo = colonna.astype("string").str.strip()
    data = pd.to_datetime(testo, format=FORMATI_DATA[0], errors="coerce")
    standard = data.notna()
    for formato in FORMATI_DATA[1:]:
        data = data.fillna(pd.to_datetime(testo, format=formato, errors="coerce"))
    riformattate = int((data.notna() & ~standard).sum())
    illeggibili = int((testo.notna() & data.isna()).sum())
    return data, riformattate, illeggibili


def _pulisci_date(df: pd.DataFrame, report: ReportPulizia) -> None:
    for col in COLONNE_DATA:
        df[col], riformattate, illeggibili = _converti_data(df[col])
        report.registra("formato_data", col, riformattate, "formato diverso da AAAA-MM-GG, convertito")
        report.registra("data_illeggibile", col, illeggibili, "data non interpretabile, resa mancante")

    # Le due date sono incompatibili e nessun'altra colonna dice qual è la denuncia corretta
    prima = df["data_denuncia"] < df["data_accadimento"]
    df.loc[prima, "data_denuncia"] = pd.NaT
    report.registra(
        "denuncia_prima_di_accadimento", "data_denuncia", prima.sum(),
        "precedente all'accadimento, resa mancante",
    )

    inizio = df["data_denuncia"].fillna(df["data_accadimento"])
    chiusa_prima = df["data_chiusura"] < inizio
    df.loc[chiusa_prima, "data_chiusura"] = pd.NaT
    report.registra(
        "chiusura_prima_di_denuncia", "data_chiusura", chiusa_prima.sum(),
        "precedente alla denuncia, resa mancante",
    )

    future = df["data_denuncia"] > DATA_ESTRAZIONE
    report.registra(
        "denuncia_dopo_estrazione", "data_denuncia", future.sum(),
        "successiva alla data di estrazione, lasciata com'è",
    )


# --- Importi --------------------------------------------------------------------------
def _converti_importo(colonna: pd.Series) -> tuple[pd.Series, int]:
    """Converte in numero; il formato italiano ("1.234,50") si riconosce dalla virgola decimale."""
    testo = colonna.astype("string").str.strip()
    italiano = testo.str.fullmatch(r"-?\d{1,3}(\.\d{3})*,\d+|-?\d+,\d+").fillna(False).astype(bool)
    normale = testo.where(
        ~italiano,
        testo.str.replace(".", "", regex=False).str.replace(",", ".", regex=False),
    )
    numero = pd.to_numeric(normale, errors="coerce").astype(float)
    if (testo.notna() & numero.isna()).any():
        esempi = sorted(testo[testo.notna() & numero.isna()].unique())[:5]
        raise ValueError(f"Importi non riconosciuti in '{colonna.name}': {esempi}")
    return numero, int(italiano.sum())


def _pulisci_importi(df: pd.DataFrame, report: ReportPulizia) -> None:
    for col in COLONNE_IMPORTO:
        df[col], italiani = _converti_importo(df[col])
        report.registra("formato_numerico", col, italiani, "scritto in formato italiano, convertito")

    _correggi_riserva_fuori_scala(df, report)

    negativo = df["importo_liquidato"] < 0
    rapporto = df["importo_liquidato"].abs() / df["importo_riservato"]
    errore_segno = negativo & rapporto.between(*RAPPORTO_COERENTE)
    non_spiegato = negativo & ~errore_segno
    df.loc[errore_segno, "importo_liquidato"] = df.loc[errore_segno, "importo_liquidato"].abs()
    df.loc[non_spiegato, "importo_liquidato"] = np.nan
    report.registra(
        "importo_negativo_corretto", "importo_liquidato", errore_segno.sum(),
        "negativo ma coerente con la riserva, corretto il segno",
    )
    report.registra(
        "importo_negativo_scartato", "importo_liquidato", non_spiegato.sum(),
        "negativo e non confrontabile con la riserva, reso mancante",
    )


def _correggi_riserva_fuori_scala(df: pd.DataFrame, report: ReportPulizia) -> None:
    riserva = df["importo_riservato"]
    liquidato = df["importo_liquidato"].abs()

    # 1. C'è un liquidato di confronto: il rapporto dice se la riserva è scritta x100
    confrontabile = liquidato.notna() & riserva.notna()
    danno = liquidato + df["franchigia"]  # la riserva stima il danno al lordo della franchigia
    x100 = confrontabile & (riserva / danno).between(*RAPPORTO_X100)

    # 2. Nessun confronto possibile: si guarda la distanza dal gruppo (garanzia, tipo di danno)
    log = np.log10(riserva.where(riserva > 0))
    gruppi = [df["ramo"], df["garanzia"], df["tipo_danno"]]
    mediana = log.groupby(gruppi).transform("median")
    mad = (log - mediana).abs().groupby(gruppi).transform("median") * 1.4826
    sospetta = ~confrontabile & ((log - mediana) > SOGLIA_FUORI_SCALA * mad) & (mad > 0)

    df.loc[x100, "importo_riservato"] = (riserva[x100] / 100).round(2)
    df.loc[sospetta, "importo_riservato"] = np.nan
    report.registra(
        "riserva_x100_corretta", "importo_riservato", x100.sum(),
        "circa 100 volte il liquidato, divisa per 100",
    )
    report.registra(
        "riserva_sospetta_scartata", "importo_riservato", sospetta.sum(),
        "fuori scala rispetto alla garanzia e senza liquidato di confronto, resa mancante",
    )


# --- Polizza e flag -------------------------------------------------------------------
def _pulisci_polizza_e_flag(df: pd.DataFrame, report: ReportPulizia) -> None:
    giorni = pd.to_numeric(df["giorni_da_inizio_polizza"], errors="raise")
    fuori = giorni.notna() & ~giorni.between(0, MAX_GIORNI_POLIZZA)
    df["giorni_da_inizio_polizza"] = giorni.mask(fuori).astype(float)
    report.registra(
        "giorni_polizza_fuori_range", "giorni_da_inizio_polizza", fuori.sum(),
        "negativo o oltre 50 anni, reso mancante",
    )

    testo = _chiave(df["flag_antifrode"])
    flag = testo.map(FLAG)
    if (flag.isna()).any():
        raise ValueError(f"Flag antifrode non riconosciuti: {sorted(testo[flag.isna()].dropna().unique())[:5]}")
    df["flag_antifrode"] = flag.astype(int)
    report.registra(
        "flag_codifica", "flag_antifrode", (~testo.isin(["0", "1"])).sum(),
        "scritto come Si/No o TRUE/FALSE, convertito in 1/0",
    )


# --- Mancanti non recuperabili --------------------------------------------------------
def _conta_mancanti(df: pd.DataFrame, report: ReportPulizia) -> None:
    """Valori assenti che non si possono ricostruire: restano mancanti, ma dichiarati."""
    report.registra(
        "canale_mancante", "canale_denuncia", df["canale_denuncia"].isna().sum(),
        "mancante e non ricostruibile, lasciato vuoto",
    )
    report.registra(
        "riserva_mancante", "importo_riservato", df["importo_riservato"].isna().sum(),
        "totale mancanti dopo la pulizia, comprese le riserve scartate",
    )
    senza = (df["stato"] == "Liquidato") & df["importo_liquidato"].isna()
    report.registra(
        "liquidato_senza_importo", "importo_liquidato", senza.sum(),
        "Liquidati senza importo utilizzabile, lasciati vuoti",
    )
