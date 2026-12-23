import { useCallback, useEffect, useRef, useState } from 'react'
import { sendMessage, resetConversation, getHealth } from './api.js'
import ChatMessage from './components/ChatMessage.jsx'
import ChatInput from './components/ChatInput.jsx'
import TypingIndicator from './components/TypingIndicator.jsx'
import ServiceStatus from './components/ServiceStatus.jsx'
import './App.css'

const SUGGESTIONS = [
  'Qual è la franchigia per gli eventi atmosferici sulle auto?',
  'Come è cambiato il numero di sinistri per eventi atmosferici nel tempo?',
  'Qual è il tempo medio di liquidazione per centro liquidazione?',
  'Rispettiamo i tempi di liquidazione previsti dalla procedura?',
]

// Ogni quanto ricontrollare lo stato dei servizi (ms)
const HEALTH_INTERVAL_MS = 30000

const WELCOME = {
  role: 'assistant',
  content:
    "Ciao, sono l'assistente dell'Ufficio Sinistri di **Penisola Assicurazioni**. " +
    'Posso rispondere su polizze, procedure e regole interne, e analizzare i dati dei sinistri 2023 - 2026 con grafici.',
}

export default function App() {
  const [sessionId, setSessionId] = useState(null) // assegnato dal server alla prima risposta
  const [messages, setMessages] = useState([WELCOME])
  const [loading, setLoading] = useState(false)
  const [health, setHealth] = useState(null)
  const bottomRef = useRef(null)

  // Stato dei servizi: al caricamento, ogni 30 secondi e prima/dopo ogni invio
  const refreshHealth = useCallback(() => {
    getHealth()
      .then(setHealth)
      .catch(() => setHealth({ backend: 'non raggiungibile', chroma: 'sconosciuto', dataAgent: 'sconosciuto' }))
  }, [])

  useEffect(() => {
    refreshHealth()
    const id = setInterval(refreshHealth, HEALTH_INTERVAL_MS)
    return () => clearInterval(id)
  }, [refreshHealth])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, loading])

  async function handleSend(text) {
    setMessages((prev) => [...prev, { role: 'user', content: text }])
    setLoading(true)
    refreshHealth()
    try {
      const { reply, citazioni, charts, steps, dallaCache, sessionId: assegnato } = await sendMessage(text, sessionId)
      setSessionId(assegnato)
      setMessages((prev) => [...prev, { role: 'assistant', content: reply, citazioni, charts, steps, dallaCache }])
    } catch (err) {
      const scaduta = err.status === 410
      if (scaduta) setSessionId(null)
      const content = scaduta ? err.message : `Si è verificato un errore: ${err.message}`
      setMessages((prev) => [...prev, { role: 'assistant', content, error: true }])
    } finally {
      setLoading(false)
      refreshHealth()
    }
  }

  function handleReset() {
    // Senza attendere il server: altrimenti una domanda inviata subito dopo andrebbe persa
    if (sessionId) resetConversation(sessionId)
    setSessionId(null)
    setMessages([WELCOME])
  }

  const onlyWelcome = messages.length === 1

  return (
    <div className="app">
      <header className="app-header">
        <div>
          <h1>Penisola Assicurazioni</h1>
          <p>Assistente Ufficio Sinistri</p>
        </div>
        <div className="header-actions">
          <ServiceStatus health={health} />
          <button className="secondary-button" onClick={handleReset} disabled={loading}>
            Nuova conversazione
          </button>
        </div>
      </header>

      <main className="chat">
        {messages.map((m, i) => (
          <ChatMessage key={i} message={m} />
        ))}
        {onlyWelcome && (
          <div className="suggestions">
            {SUGGESTIONS.map((s) => (
              <button key={s} className="suggestion" onClick={() => handleSend(s)} disabled={loading}>
                {s}
              </button>
            ))}
          </div>
        )}
        {loading && <TypingIndicator />}
        <div ref={bottomRef} />
      </main>

      <ChatInput onSend={handleSend} disabled={loading} />
    </div>
  )
}
