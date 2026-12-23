// Citazioni native di Claude: i brani vengono inviati come blocchi search_result e ogni citazione
// contiene il testo esatto del paragrafo citato, ripreso dall'API e non riscritto dal modello.

/** Contenuto del tool_result: blocchi citabili per i documenti, JSON per tutto il resto (non si possono mescolare). */
export function contenutoRisultato(risultato) {
  if (!risultato.risultati?.length) return JSON.stringify(risultato);
  return risultato.risultati.map((r) => ({
    type: "search_result",
    source: r.documento,
    title: r.sezione,
    content: r.paragrafi.map((text) => ({ type: "text", text })),
    citations: { enabled: true },
  }));
}

// Il richiamo va prima degli spazi finali e, nelle tabelle, dentro la cella
const FINE_TESTO = /\s*\|?\s*$/;

/**
 * Unisce i blocchi di testo e segna le citazioni con richiami [^1], [^2]...
 * Con le citazioni una frase può essere divisa in più blocchi: vanno uniti senza separatori.
 */
export function testoConCitazioni(content) {
  const citazioni = [];
  const numeri = new Map();
  const testo = content
    .filter((b) => b.type === "text")
    .map(({ text, citations }) => {
      const richiami = new Set();
      for (const c of citations ?? []) {
        if (c.type !== "search_result_location") continue;
        const chiave = `${c.search_result_index}:${c.start_block_index}:${c.end_block_index}`;
        if (!numeri.has(chiave)) {
          citazioni.push({ documento: c.source, sezione: c.title, testo: c.cited_text });
          numeri.set(chiave, citazioni.length);
        }
        richiami.add(`[^${numeri.get(chiave)}]`);
      }
      if (richiami.size === 0) return text;
      const fine = text.match(FINE_TESTO).index;
      return text.slice(0, fine) + [...richiami].join("") + text.slice(fine);
    })
    .join("")
    .trim();
  return { testo, citazioni };
}

/** Nella cronologia i richiami non servono: Claude potrebbe imitarli senza una fonte dietro. */
export const senzaRichiami = (testo) => testo.replace(/\[\^\d+\]/g, "");
