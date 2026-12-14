# Knowledge base

Inserisci qui i documenti della knowledge base in formato `.md` o `.txt`
(ad esempio `manuale_ufficio_sinistri.md`).

- I file il cui nome inizia con `_` (come questo) vengono ignorati dall'indicizzazione.
- Dopo ogni modifica ai documenti, rilancia l'indicizzazione: `cd backend && npm run ingest`.
- Garanzie, franchigie e motivi di rifiuto descritti nei documenti devono coincidere con quelli
  del dataset (vedi `scripts/generate_dataset.py`), così le risposte che combinano documenti e dati sono coerenti.
