// Stato della risposta in arrivo, aggiornato dagli eventi del backend (vedi backend/src/flusso.js).

export const INIZIO = { testo: '', strumenti: [], turno: 0 }

export function aggiorna(attesa, evento, dati) {
  switch (evento) {
    case 'testo':
      return { ...attesa, testo: attesa.testo + dati.delta }
    case 'strumenti':
      // Il testo scritto prima di usare gli strumenti non fa parte della risposta
      return { testo: '', turno: attesa.strumenti.length, strumenti: [...attesa.strumenti, ...dati.nomi.map((tool) => ({ tool }))] }
    case 'strumento':
      // L'indice riparte da zero a ogni turno
      return { ...attesa, strumenti: attesa.strumenti.map((s, i) => (i === attesa.turno + dati.indice ? { ...s, ok: dati.ok } : s)) }
    default:
      return attesa
  }
}

const IN_CORSO = { cerca_documenti: 'cercando nei documenti', analizza_dati: 'analizzando i dati' }

export function descrivi({ testo, strumenti }) {
  if (testo) return 'Sto scrivendo...'
  const attivi = strumenti.filter((s) => s.ok === undefined).map((s) => IN_CORSO[s.tool] ?? 'usando uno strumento')
  if (attivi.length) return `Sto ${[...new Set(attivi)].join(' e ')}...`
  return strumenti.length ? 'Sto preparando la risposta...' : 'Sto ragionando...'
}
