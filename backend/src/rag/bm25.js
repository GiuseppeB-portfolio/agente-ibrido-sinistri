// Ricerca lessicale BM25: trova i termini esatti ("art. 148", "KPI-1", "PU") che gli embedding confondono.
const K1 = 1.2;
const B = 0.75;

const VUOTE = new Set(
  ("a ad al allo alla ai agli alle all anche c che chi ci come con cosa cui d da dal dallo dalla dai dagli dalle dall dei del " +
  "dello della degli delle dell di dove e ed era fa fra gli ha hanno i il in io l la le lo ma mi mio mia ne nei nel nello nella negli " +
  "nelle nell non nostro nostra o ogni per piu puo qual quale quali quando quanto quanti quanta quante questo questa quello " +
  "quella s se si sia sono su sua sue sugli sui sul sullo sulla sulle sull suo tra un uno una vi viene").split(" ")
);

/** Parole significative, senza accenti e senza la vocale finale: "franchigia" e "franchigie" coincidono. */
export function parole(testo) {
  return (testo.toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").match(/[a-z0-9]+(?:-[a-z0-9]+)*/g) ?? [])
    .filter((p) => !VUOTE.has(p))
    .map((p) => (p.length > 4 && !/\d/.test(p) ? p.replace(/(?:hi|he|[aeio])$/, "") : p));
}

/** Prepara l'indice una volta e restituisce la funzione di ricerca: [{ indice, punteggio }] in ordine decrescente. */
export function creaBm25(testi) {
  const documenti = testi.map((t) => {
    const frequenze = new Map();
    const lista = parole(t);
    for (const p of lista) frequenze.set(p, (frequenze.get(p) ?? 0) + 1);
    return { frequenze, lunghezza: lista.length };
  });
  const media = documenti.reduce((s, d) => s + d.lunghezza, 0) / (documenti.length || 1) || 1;
  const presenze = new Map();
  for (const d of documenti) for (const p of d.frequenze.keys()) presenze.set(p, (presenze.get(p) ?? 0) + 1);

  return (domanda) => {
    const termini = [...new Set(parole(domanda))].filter((p) => presenze.has(p));
    return documenti
      .map(({ frequenze, lunghezza }, indice) => {
        let punteggio = 0;
        for (const p of termini) {
          const f = frequenze.get(p) ?? 0;
          const n = presenze.get(p);
          const idf = Math.log(1 + (documenti.length - n + 0.5) / (n + 0.5));
          punteggio += (idf * f * (K1 + 1)) / (f + K1 * (1 - B + (B * lunghezza) / media));
        }
        return { indice, punteggio };
      })
      .filter((r) => r.punteggio > 0)
      .sort((a, b) => b.punteggio - a.punteggio);
  };
}
