// Schemi dei tool esposti a Claude (tool use). La descrizione è ciò su cui
// il modello si basa per scegliere: va scritta con cura, è parte del "router".
export const tools = [
  {
    name: "cerca_documenti",
    description:
      "Cerca nella documentazione interna di Penisola Assicurazioni: condizioni di polizza, garanzie, " +
      "esclusioni, franchigie, procedura di liquidazione, tempi obiettivo, gestione reclami, regole antifrode, FAQ. " +
      "Usalo per domande su regole, definizioni, procedure e su cosa è coperto o escluso. " +
      "Non contiene numeri sull'andamento effettivo dei sinistri.",
    input_schema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Domanda autonoma e specifica da cercare nei documenti, in italiano.",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "analizza_dati",
    description:
      "Analizza il dataset dei sinistri (CSV, 2023 - giugno 2026) con un agente Python/pandas che pulisce i dati, " +
      "calcola metriche e può generare grafici. Usalo per conteggi, medie, trend, confronti tra regioni, garanzie, " +
      "canali o periodi, tempi di liquidazione, importi, tassi di rifiuto e segnalazioni antifrode.",
    input_schema: {
      type: "object",
      properties: {
        domanda: {
          type: "string",
          description:
            "Richiesta di analisi completa e autonoma (senza riferimenti impliciti alla conversazione), in italiano.",
        },
        grafico: {
          type: "boolean",
          description: "true se un grafico aiuta a comunicare il risultato (trend, confronti, distribuzioni).",
        },
      },
      required: ["domanda", "grafico"],
    },
  },
];
