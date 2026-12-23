// Schemi dei tool esposti a Claude (tool use). La descrizione è ciò su cui
// il modello si basa per scegliere: va scritta con cura, è parte del "router".
// Lo schema zod è l'unica definizione: genera quello inviato a Claude e valida gli input ricevuti.
import { z } from "zod";

export const schemi = {
  cerca_documenti: z.object({
    query: z.string().trim().min(2).max(500)
      .describe("Domanda autonoma e specifica da cercare nei documenti, in italiano."),
  }),
  // Stessi limiti di AnalyzeRequest in data_agent/app.py
  analizza_dati: z.object({
    domanda: z.string().trim().min(3).max(2000)
      .describe("Richiesta di analisi completa e autonoma (senza riferimenti impliciti alla conversazione), in italiano."),
    grafico: z.boolean()
      .describe("true se un grafico aiuta a comunicare il risultato (trend, confronti, distribuzioni)."),
  }),
};

const descrizioni = {
  cerca_documenti:
    "Cerca nella documentazione interna di Penisola Assicurazioni: condizioni di polizza, garanzie, " +
    "esclusioni, franchigie, procedura di liquidazione, tempi obiettivo, gestione reclami, regole antifrode, FAQ. " +
    "Usalo per domande su regole, definizioni, procedure e su cosa è coperto o escluso. " +
    "Non contiene numeri sull'andamento effettivo dei sinistri.",
  analizza_dati:
    "Analizza il dataset dei sinistri (2023 - giugno 2026), già pulito, con un agente Python/pandas che " +
    "calcola metriche e può generare grafici. Usalo per conteggi, medie, trend, confronti tra regioni, garanzie, " +
    "canali o periodi, tempi di liquidazione, importi, tassi di rifiuto e segnalazioni antifrode.",
};

export const tools = Object.entries(schemi).map(([name, schema]) => {
  const { $schema, ...input_schema } = z.toJSONSchema(schema);
  return { name, description: descrizioni[name], input_schema };
});
