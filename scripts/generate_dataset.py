"""
Generatore del dataset sinistri di Penisola Assicurazioni (compagnia fittizia).

Uso:
    python scripts/generate_dataset.py
    python scripts/generate_dataset.py --seed 42 --out data/sinistri_penisola.csv

Output:
    data/sinistri_penisola.csv               dataset "sporco" da dare all'agente
    data/validazione/anomalie_inserite.csv   registro delle anomalie inserite (NON darlo all'agente)
    data/validazione/sinistri_puliti.csv     versione pulita di riferimento, per verificare il cleaning

Perimetro (ipotesi documentata):
    - compagnia con circa 200.000 polizze auto e casa in 9 regioni (3 Nord, 3 Centro, 3 Sud)
    - sinistri con data di accadimento dal 01/01/2023 al 30/06/2026
    - data di estrazione: 30/06/2026 (i sinistri non ancora chiusi a quella data risultano "Aperto")

Pattern inseriti di proposito (da far scoprire all'agente):
    P1. Grandinate nel Nord a luglio 2023: picco di sinistri "Eventi atmosferici"
        in Lombardia e Veneto tra il 19 e il 25 luglio 2023.
    P2. Rallentamento del centro liquidazione di Roma: per i sinistri denunciati nella
        provincia di Roma tra settembre 2025 e marzo 2026 i tempi di liquidazione
        sono circa il doppio del normale.
    P3. Segnali antifrode: i sinistri avvenuti entro 30 giorni dall'inizio della polizza
        o denunciati con oltre 60 giorni di ritardo hanno un tasso di flag antifrode
        e di rifiuto molto più alto.
    P4. Crescita del canale App (dal 10% circa nel 2023 a oltre il 30% nel 2026),
        con liquidazione dei sinistri Cristalli più rapida se denunciati via App.
    Inoltre (pattern "di mercato", coerente con i dati IVASS): in Campania costo medio
    e quota di sinistri RC con lesioni più alti della media.
"""

import argparse
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pandas as pd

# --------------------------------------------------------------------------------------
# Parametri generali
# --------------------------------------------------------------------------------------
DATA_INIZIO = date(2023, 1, 1)
DATA_FINE = date(2026, 6, 30)
DATA_ESTRAZIONE = date(2026, 6, 30)
N_BASE = 27_000            # sinistri "ordinari"
N_GRANDINE_2023 = 1_200    # sinistri aggiuntivi del pattern P1
QUOTA_DUPLICATI = 0.009    # righe duplicate aggiunte

# Regioni: macroarea, peso sul portafoglio, province (sigla, nome, peso nella regione),
# moltiplicatore del costo medio, quota di sinistri RC con lesioni
REGIONI = {
    "Lombardia":      ("Nord",   0.20, [("MI", "Milano", .50), ("BG", "Bergamo", .18), ("BS", "Brescia", .20), ("VA", "Varese", .12)], 1.05, 0.10),
    "Veneto":         ("Nord",   0.12, [("VE", "Venezia", .28), ("VR", "Verona", .27), ("PD", "Padova", .27), ("TV", "Treviso", .18)], 1.00, 0.10),
    "Emilia-Romagna": ("Nord",   0.11, [("BO", "Bologna", .38), ("MO", "Modena", .24), ("PR", "Parma", .20), ("RA", "Ravenna", .18)], 1.00, 0.11),
    "Toscana":        ("Centro", 0.09, [("FI", "Firenze", .50), ("PI", "Pisa", .25), ("LI", "Livorno", .25)], 1.00, 0.13),
    "Lazio":          ("Centro", 0.14, [("RM", "Roma", .75), ("LT", "Latina", .14), ("FR", "Frosinone", .11)], 1.07, 0.15),
    "Marche":         ("Centro", 0.05, [("AN", "Ancona", .45), ("PU", "Pesaro e Urbino", .30), ("MC", "Macerata", .25)], 0.97, 0.11),
    "Campania":       ("Sud",    0.15, [("NA", "Napoli", .60), ("SA", "Salerno", .25), ("CE", "Caserta", .15)], 1.18, 0.24),
    "Puglia":         ("Sud",    0.09, [("BA", "Bari", .50), ("LE", "Lecce", .28), ("TA", "Taranto", .22)], 1.08, 0.17),
    "Calabria":       ("Sud",    0.05, [("CS", "Cosenza", .38), ("RC", "Reggio Calabria", .35), ("CZ", "Catanzaro", .27)], 1.02, 0.16),
}

CENTRO_LIQUIDAZIONE = {"Nord": "Milano", "Centro": "Roma", "Sud": "Napoli"}
N_LIQUIDATORI = {"Nord": 16, "Centro": 12, "Sud": 12}

QUOTA_RAMO_AUTO = 0.70

# Garanzie: peso nel ramo, costo mediano (euro), dispersione lognormale, giorni mediani
# di liquidazione, franchigia, tasso base di rifiuto, motivi di rifiuto
GARANZIE = {
    "Auto": {
        "RC Auto":             (0.55, 1_900, 0.70, 35, 0,   0.08, ["Responsabilità esclusiva della controparte", "Documentazione incompleta", "Conducente non abilitato alla guida"]),
        "Cristalli":           (0.15,   550, 0.35, 10, 0,   0.05, ["Danno non riconducibile a rottura accidentale", "Massimale annuo esaurito"]),
        "Eventi atmosferici":  (0.08, 2_300, 0.60, 40, 250, 0.10, ["Evento atmosferico non documentato", "Danno preesistente alla stipula"]),
        "Furto e incendio":    (0.08, 7_500, 0.80, 75, 0,   0.12, ["Mancata denuncia all'autorità", "Chiavi lasciate a bordo del veicolo"]),
        "Kasko":               (0.07, 3_200, 0.70, 45, 500, 0.09, ["Guida in stato di ebbrezza", "Conducente non abilitato alla guida"]),
        "Atti vandalici":      (0.07, 1_100, 0.55, 30, 150, 0.10, ["Danno preesistente alla stipula", "Mancata denuncia all'autorità"]),
    },
    "Casa": {
        "Danni da acqua":      (0.35, 1_800, 0.65, 45, 150, 0.14, ["Infiltrazione lenta e graduale", "Mancata manutenzione dell'impianto"]),
        "Eventi atmosferici":  (0.15, 2_600, 0.70, 50, 250, 0.10, ["Evento atmosferico non documentato", "Danno a beni all'aperto non coperti"]),
        "Furto":               (0.15, 2_900, 0.75, 60, 0,   0.15, ["Assenza di segni di effrazione", "Mancata denuncia all'autorità"]),
        "RC Famiglia":         (0.15, 1_500, 0.80, 55, 0,   0.11, ["Danno a familiari conviventi", "Attività professionale esclusa"]),
        "Fenomeno elettrico":  (0.12,   700, 0.50, 25, 100, 0.09, ["Apparecchio con più di 10 anni", "Danno da usura"]),
        "Incendio":            (0.08, 9_000, 0.95, 90, 0,   0.06, ["Dolo dell'assicurato", "Documentazione incompleta"]),
    },
}

# Tipo di danno per la RC Auto: (costo mediano, dispersione, giorni mediani)
TIPO_DANNO_RC = {
    "Solo cose":      (2_100, 0.60, 30),
    "Lesioni lievi":  (6_800, 0.55, 140),
    "Lesioni gravi":  (45_000, 0.80, 420),
}
QUOTA_LESIONI_GRAVI = 0.012

CANALI = ["Agenzia", "App", "Call center", "Email"]


# --------------------------------------------------------------------------------------
# Stagionalità: peso relativo per mese (1-12) per ciascuna garanzia
# --------------------------------------------------------------------------------------
def peso_mensile(garanzia: str, mese: int) -> float:
    if garanzia == "Eventi atmosferici":
        return [0.4, 0.4, 0.6, 0.8, 1.4, 2.2, 2.4, 2.0, 1.5, 1.0, 0.8, 0.5][mese - 1]
    if garanzia == "Danni da acqua":
        return [1.4, 1.3, 1.1, 0.9, 0.8, 0.7, 0.7, 0.7, 0.9, 1.1, 1.3, 1.4][mese - 1]
    if garanzia in ("Furto", "Furto e incendio"):
        return [1.2, 1.1, 1.0, 0.9, 0.9, 0.9, 1.0, 1.2, 0.9, 1.0, 1.1, 1.3][mese - 1]
    if garanzia == "Fenomeno elettrico":
        return [0.7, 0.7, 0.8, 0.9, 1.2, 1.5, 1.6, 1.5, 1.1, 0.9, 0.7, 0.7][mese - 1]
    # RC e altre: leggero picco in autunno e prima delle ferie
    return [0.95, 0.9, 1.0, 1.0, 1.05, 1.05, 1.1, 0.85, 1.05, 1.1, 1.05, 1.0][mese - 1]


def pesi_giornalieri(garanzia: str, giorni: list[date]) -> np.ndarray:
    # crescita del portafoglio: circa +5% annuo
    w = np.array([
        peso_mensile(garanzia, g.month) * (1.05 ** ((g - DATA_INIZIO).days / 365))
        for g in giorni
    ])
    return w / w.sum()


# --------------------------------------------------------------------------------------
# Generazione dei sinistri "puliti"
# --------------------------------------------------------------------------------------
def quota_app(d: date) -> float:
    """Quota di sinistri denunciati via App: cresce linearmente dal 10% al 34%."""
    t = (d - DATA_INIZIO).days / (DATA_FINE - DATA_INIZIO).days
    return 0.10 + 0.24 * t


def scegli_canale(rng, d: date) -> str:
    p_app = quota_app(d)
    resto = 1 - p_app
    p = [0.55 * resto, p_app, 0.35 * resto, 0.10 * resto]
    return rng.choice(CANALI, p=p)


def genera(seed: int) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    giorni = [DATA_INIZIO + timedelta(days=i) for i in range((DATA_FINE - DATA_INIZIO).days + 1)]
    cache_pesi = {}

    regioni = list(REGIONI)
    pesi_regioni = np.array([REGIONI[r][1] for r in regioni])

    liquidatori = {
        macro: [f"LIQ-{macro[:1]}{i:02d}" for i in range(1, n + 1)]
        for macro, n in N_LIQUIDATORI.items()
    }

    righe = []

    def nuovo_sinistro(regione: str, ramo: str, garanzia: str, data_acc: date | None = None):
        macro, _, province, molt_costo, quota_lesioni = REGIONI[regione]
        sigle = [p[0] for p in province]
        pesi_prov = np.array([p[2] for p in province])
        idx_prov = rng.choice(len(sigle), p=pesi_prov / pesi_prov.sum())
        sigla, nome_prov = province[idx_prov][0], province[idx_prov][1]

        peso, mediana, disp, giorni_med, franchigia, p_rifiuto, motivi = GARANZIE[ramo][garanzia]

        if data_acc is None:
            if garanzia not in cache_pesi:
                cache_pesi[garanzia] = pesi_giornalieri(garanzia, giorni)
            data_acc = giorni[rng.choice(len(giorni), p=cache_pesi[garanzia])]

        # tipo di danno (solo RC Auto)
        tipo_danno = "Cose"
        if garanzia == "RC Auto":
            u = rng.random()
            if u < QUOTA_LESIONI_GRAVI:
                tipo_danno = "Lesioni gravi"
            elif u < quota_lesioni:
                tipo_danno = "Lesioni lievi"
            else:
                tipo_danno = "Solo cose"
            mediana, disp, giorni_med = TIPO_DANNO_RC[tipo_danno]

        # giorni dall'inizio della polizza e ritardo nella denuncia
        giorni_polizza = int(rng.integers(0, 30)) if rng.random() < 0.04 else int(rng.integers(30, 3650))
        canale = scegli_canale(rng, data_acc)
        if rng.random() < 0.02:
            ritardo = int(rng.integers(61, 180))
        else:
            ritardo = int(rng.geometric(0.55 if canale == "App" else 0.30)) - 1
        data_den = data_acc + timedelta(days=ritardo)

        # flag antifrode (P3)
        p_frode = 0.02
        if giorni_polizza < 30:
            p_frode += 0.18
        if ritardo > 60:
            p_frode += 0.22
        if garanzia in ("Furto e incendio", "Furto", "Incendio"):
            p_frode += 0.03
        flag_frode = int(rng.random() < p_frode)

        # costo "vero" del danno
        costo = float(rng.lognormal(np.log(mediana * molt_costo), disp))
        riservato = round(costo * float(rng.lognormal(0, 0.18)), 2)

        # tempi di liquidazione
        giorni_liq = float(rng.lognormal(np.log(giorni_med), 0.45))
        if garanzia == "Cristalli" and canale == "App":
            giorni_liq *= 0.55  # P4
        if sigla == "RM" and date(2025, 9, 1) <= data_den <= date(2026, 3, 31):
            giorni_liq *= 2.1   # P2
        if flag_frode:
            giorni_liq *= 1.6
        giorni_liq = max(1, int(round(giorni_liq)))
        data_chiusura = data_den + timedelta(days=giorni_liq)

        # stato
        p_rif = 0.45 if flag_frode else p_rifiuto
        if data_chiusura > DATA_ESTRAZIONE:
            stato, data_chiusura, liquidato, motivo = "Aperto", None, None, None
        else:
            u = rng.random()
            if u < p_rif:
                stato, liquidato, motivo = "Respinto", None, rng.choice(motivi)
            elif u < p_rif + 0.04:
                stato, liquidato, motivo = "Senza seguito", None, None
            else:
                stato, motivo = "Liquidato", None
                liquidato = round(max(costo - franchigia, 50.0), 2)

        righe.append({
            "numero_polizza": f"{'AU' if ramo == 'Auto' else 'CA'}{int(rng.integers(1_000_000, 9_999_999))}",
            "data_accadimento": data_acc,
            "data_denuncia": data_den,
            "data_chiusura": data_chiusura,
            "macroarea": macro,
            "regione": regione,
            "provincia": sigla,
            "ramo": ramo,
            "garanzia": garanzia,
            "tipo_danno": tipo_danno,
            "canale_denuncia": canale,
            "centro_liquidazione": CENTRO_LIQUIDAZIONE[macro],
            "liquidatore": rng.choice(liquidatori[macro]),
            "stato": stato,
            "motivo_rifiuto": motivo,
            "franchigia": franchigia,
            "importo_riservato": riservato,
            "importo_liquidato": liquidato,
            "giorni_da_inizio_polizza": giorni_polizza,
            "flag_antifrode": flag_frode,
        })

    # sinistri ordinari
    for _ in range(N_BASE):
        regione = rng.choice(regioni, p=pesi_regioni / pesi_regioni.sum())
        ramo = "Auto" if rng.random() < QUOTA_RAMO_AUTO else "Casa"
        nomi = list(GARANZIE[ramo])
        pesi_g = np.array([GARANZIE[ramo][g][0] for g in nomi])
        garanzia = rng.choice(nomi, p=pesi_g / pesi_g.sum())
        nuovo_sinistro(regione, ramo, garanzia)

    # P1: grandinate di luglio 2023 in Lombardia e Veneto
    giorni_grandine = [date(2023, 7, d) for d in range(19, 26)]
    for _ in range(N_GRANDINE_2023):
        regione = rng.choice(["Lombardia", "Veneto"], p=[0.6, 0.4])
        ramo = "Auto" if rng.random() < 0.75 else "Casa"
        nuovo_sinistro(regione, ramo, "Eventi atmosferici", data_acc=rng.choice(giorni_grandine))

    df = pd.DataFrame(righe)
    df = df.sort_values("data_denuncia", kind="stable").reset_index(drop=True)
    df.insert(0, "id_sinistro", [
        f"SIN-{d.year}-{i:06d}" for i, d in enumerate(df["data_denuncia"], start=1)
    ])
    return df


# --------------------------------------------------------------------------------------
# Inserimento delle anomalie
# --------------------------------------------------------------------------------------
def sporca(df_pulito: pd.DataFrame, seed: int) -> tuple[pd.DataFrame, pd.DataFrame]:
    rng = np.random.default_rng(seed + 1)
    df = df_pulito.copy()
    for c in ["data_accadimento", "data_denuncia", "data_chiusura"]:
        df[c] = df[c].map(lambda d: d.isoformat() if d is not None and not pd.isna(d) else None).astype(object)
    for c in ["provincia", "garanzia", "stato", "regione", "canale_denuncia",
              "importo_riservato", "importo_liquidato", "giorni_da_inizio_polizza", "flag_antifrode"]:
        df[c] = df[c].astype(object)

    registro = []
    n = len(df)

    def campiona(quota, filtro=None):
        idx = df.index if filtro is None else df.index[filtro]
        k = int(round(quota * n))
        return rng.choice(idx, size=min(k, len(idx)), replace=False)

    def log(i, colonna, tipo, prima, dopo):
        registro.append({"id_sinistro": df.at[i, "id_sinistro"], "colonna": colonna,
                         "tipo_anomalia": tipo, "valore_corretto": prima, "valore_sporco": dopo})

    # 1. formati di data incoerenti
    for i in campiona(0.008):
        v = df.at[i, "data_accadimento"]
        d = date.fromisoformat(v)
        nuovo = d.strftime("%d/%m/%Y") if rng.random() < 0.7 else d.strftime("%Y/%m/%d")
        df.at[i, "data_accadimento"] = nuovo
        log(i, "data_accadimento", "formato_data", v, nuovo)

    # 2. data di chiusura precedente alla denuncia
    for i in campiona(0.003, df["data_chiusura"].notna()):
        den = date.fromisoformat(df.at[i, "data_denuncia"])
        nuovo = (den - timedelta(days=int(rng.integers(1, 40)))).isoformat()
        log(i, "data_chiusura", "chiusura_prima_di_denuncia", df.at[i, "data_chiusura"], nuovo)
        df.at[i, "data_chiusura"] = nuovo

    # 3. data di denuncia precedente all'accadimento
    for i in campiona(0.002):
        v = df.at[i, "data_accadimento"]
        try:
            acc = date.fromisoformat(v)
        except ValueError:
            continue
        nuovo = (acc - timedelta(days=int(rng.integers(1, 15)))).isoformat()
        log(i, "data_denuncia", "denuncia_prima_di_accadimento", df.at[i, "data_denuncia"], nuovo)
        df.at[i, "data_denuncia"] = nuovo

    # 4. province scritte in modo incoerente
    nomi_prov = {p[0]: p[1] for r in REGIONI.values() for p in r[2]}
    for i in campiona(0.01):
        s = df.at[i, "provincia"]
        nuovo = rng.choice([nomi_prov[s], nomi_prov[s].lower(), s.lower(), f" {s}", f"{s} "])
        df.at[i, "provincia"] = nuovo
        log(i, "provincia", "provincia_incoerente", s, nuovo)

    # 5. garanzie scritte in modo incoerente
    varianti = {
        "RC Auto": ["RC auto", "R.C. Auto", "rc auto", "RCA"],
        "Cristalli": ["cristalli", "Cristalli ", "CRISTALLI"],
        "Eventi atmosferici": ["Eventi Atmosferici", "eventi atmosferici", "Ev. atmosferici"],
        "Danni da acqua": ["Danni acqua", "danni da acqua", "Danno da acqua"],
    }
    for i in campiona(0.008, df["garanzia"].isin(list(varianti))):
        g = df.at[i, "garanzia"]
        nuovo = rng.choice(varianti[g])
        df.at[i, "garanzia"] = nuovo
        log(i, "garanzia", "categoria_incoerente", g, nuovo)

    # 6. stato in minuscolo o con spazi
    for i in campiona(0.003):
        s = df.at[i, "stato"]
        nuovo = rng.choice([s.lower(), s.upper(), f"{s} "])
        df.at[i, "stato"] = nuovo
        log(i, "stato", "categoria_incoerente", s, nuovo)

    # 7. importi negativi
    for i in campiona(0.002, df["importo_liquidato"].notna()):
        v = df.at[i, "importo_liquidato"]
        df.at[i, "importo_liquidato"] = -v
        log(i, "importo_liquidato", "importo_negativo", v, -v)

    # 8. importi fuori scala (errore di digitazione: x100)
    for i in campiona(0.002, df["importo_riservato"].notna()):
        v = df.at[i, "importo_riservato"]
        df.at[i, "importo_riservato"] = round(v * 100, 2)
        log(i, "importo_riservato", "valore_fuori_scala", v, round(v * 100, 2))

    # 9. importi in formato italiano come testo ("1.234,50")
    for i in campiona(0.006, df["importo_liquidato"].notna()):
        v = df.at[i, "importo_liquidato"]
        if v is None or (isinstance(v, float) and v < 0):
            continue
        testo = f"{v:,.2f}".replace(",", "X").replace(".", ",").replace("X", ".")
        df.at[i, "importo_liquidato"] = testo
        log(i, "importo_liquidato", "formato_numerico", v, testo)

    # 10. valori mancanti non legittimi
    for col, quota in [("importo_riservato", 0.006), ("canale_denuncia", 0.005), ("regione", 0.003)]:
        for i in campiona(quota):
            v = df.at[i, col]
            df.at[i, col] = None
            log(i, col, "valore_mancante", v, None)

    # 11. sinistro "Liquidato" senza importo liquidato
    for i in campiona(0.003, df["stato"] == "Liquidato"):
        v = df.at[i, "importo_liquidato"]
        df.at[i, "importo_liquidato"] = None
        log(i, "importo_liquidato", "liquidato_senza_importo", v, None)

    # 12. giorni dall'inizio della polizza fuori range
    for i in campiona(0.002):
        v = df.at[i, "giorni_da_inizio_polizza"]
        nuovo = int(rng.choice([-int(rng.integers(1, 500)), 99999]))
        df.at[i, "giorni_da_inizio_polizza"] = nuovo
        log(i, "giorni_da_inizio_polizza", "valore_fuori_range", v, nuovo)

    # 13. flag antifrode codificato in modo incoerente
    for i in campiona(0.003):
        v = df.at[i, "flag_antifrode"]
        nuovo = ("Si" if v == 1 else "No") if rng.random() < 0.6 else ("TRUE" if v == 1 else "FALSE")
        df.at[i, "flag_antifrode"] = nuovo
        log(i, "flag_antifrode", "codifica_incoerente", v, nuovo)

    # 14. righe duplicate (identiche)
    idx_dup = rng.choice(df.index, size=int(round(QUOTA_DUPLICATI * n)), replace=False)
    duplicati = df.loc[idx_dup].copy()
    for i in idx_dup:
        registro.append({"id_sinistro": df.at[i, "id_sinistro"], "colonna": "(riga intera)",
                         "tipo_anomalia": "riga_duplicata", "valore_corretto": None, "valore_sporco": None})
    df = pd.concat([df, duplicati], ignore_index=True)
    df = df.sample(frac=1, random_state=seed).reset_index(drop=True)  # ordine non cronologico

    return df, pd.DataFrame(registro)


# --------------------------------------------------------------------------------------
def main():
    parser = argparse.ArgumentParser(description="Genera il dataset sinistri di Penisola Assicurazioni")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--out", default="data/sinistri_penisola.csv")
    args = parser.parse_args()

    out = Path(args.out)
    validazione = out.parent / "validazione"
    validazione.mkdir(parents=True, exist_ok=True)

    pulito = genera(args.seed)
    sporco, registro = sporca(pulito, args.seed)

    sporco.to_csv(out, index=False, encoding="utf-8")
    pulito.to_csv(validazione / "sinistri_puliti.csv", index=False, encoding="utf-8")
    registro.to_csv(validazione / "anomalie_inserite.csv", index=False, encoding="utf-8")

    print(f"Sinistri generati (puliti): {len(pulito):,}")
    print(f"Righe nel dataset sporco:   {len(sporco):,}")
    print(f"Anomalie registrate:        {len(registro):,}")
    print(registro["tipo_anomalia"].value_counts().to_string())


if __name__ == "__main__":
    main()
