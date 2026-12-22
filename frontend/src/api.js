// Chiamate al backend. Gli URL sono relativi: in sviluppo il proxy di Vite li inoltra al backend.

export async function sendMessage(message, sessionId) {
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ message, sessionId }),
  })
  const data = await res.json().catch(() => ({}))
  if (!res.ok) {
    // Il codice permette di ritrovare la richiesta nei log del backend e del data agent
    const codice = data.requestId ? ` (codice richiesta: ${data.requestId.slice(0, 8)})` : ''
    throw new Error((data.error || `Errore ${res.status}`) + codice)
  }
  return data // { reply, charts, steps }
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
