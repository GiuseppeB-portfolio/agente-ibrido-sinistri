// Chiamate al backend. Gli URL sono relativi: in sviluppo il proxy di Vite li inoltra al backend.
import { leggiEventi } from './sse.js'

/** Il codice permette di ritrovare la richiesta nei log del backend e del data agent. */
function comeErrore({ error, requestId }, status) {
  const codice = requestId ? ` (codice richiesta: ${requestId.slice(0, 8)})` : ''
  return Object.assign(new Error((error || `Errore ${status}`) + codice), { status })
}

/**
 * sessionId è null alla prima domanda: lo crea il server e torna nella risposta.
 * onEvento(evento, dati) riceve l'avanzamento; la promessa si risolve con la risposta definitiva.
 */
export async function sendMessage(message, sessionId, onEvento) {
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify({ message, sessionId }),
  })
  // Gli errori precedenti all'apertura del flusso arrivano come normali risposte JSON
  if (!res.ok) throw comeErrore(await res.json().catch(() => ({})), res.status)

  try {
    for await (const { evento, dati } of leggiEventi(res.body)) {
      if (evento === 'fine') return dati // { reply, citazioni, charts, steps, sessionId, dallaCache? }
      if (evento === 'errore') throw comeErrore(dati)
      onEvento(evento, dati)
    }
  } catch (err) {
    if (!(err instanceof TypeError)) throw err // TypeError: connessione caduta durante la lettura
  }
  throw new Error('La connessione con il server si è interrotta prima della fine della risposta. Riprova.')
}

export async function resetConversation(sessionId) {
  await fetch('/api/reset', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ sessionId }),
  }).catch(() => {})
}

export async function getHealth() {
  const res = await fetch('/api/health')
  if (!res.ok) throw new Error('backend non raggiungibile')
  return res.json()
}
