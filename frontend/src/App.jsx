import { useEffect, useRef, useState } from 'react'
import { sendMessage, resetConversation, getHealth } from './api.js'
import ChatMessage from './components/ChatMessage.jsx'
import ChatInput from './components/ChatInput.jsx'
import TypingIndicator from './components/TypingIndicator.jsx'
import ServiceStatus from './components/ServiceStatus.jsx'
import './App.css'

const newSessionId = () =>
  (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`)

const SUGGESTIONS = [
  'Qual è la franchigia per gli eventi atmosferici sulle auto?',
  'Come è cambiato il numero di sinistri per eventi atmosferici nel tempo?',
  'Qual è il tempo medio di liquidazione per centro liquidazione?',
  'Rispettiamo i tempi di liquidazione previsti dalla procedura?',
]

const WELCOME = {
  role: 'assistant',
  content:
    "Ciao, sono l'assistente dell'Ufficio Sinistri di **Penisola Assicurazioni**. " +
    'Posso rispondere su polizze, procedure e regole interne, e analizzare i dati dei sinistri 2023 - 2026 con grafici.',
}

export default function App() {
  const [sessionId, setSessionId] = useState(newSessionId)
  const [messages, setMessages] = useState([WELCOME])
  const [loading, setLoading] = useState(false)
  const [health, setHealth] = useState(null)
  const bottomRef = useRef(null)

  useEffect(() => {
    getHealth().then(setHealth).catch(() => setHealth({ backend: 'non raggiungibile' }))
  }, [])

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, loading])

  async function handleSend(text) {
    setMessages((prev) => [...prev, { role: 'user', content: text }])
    setLoading(true)
    try {
      const { reply, charts, steps } = await sendMessage(text, sessionId)
      setMessages((prev) => [...prev, { role: 'assistant', content: reply, charts, steps }])
    } catch (err) {
      setMessages((prev) => [...prev, { role: 'assistant', content: `Si è verificato un errore: ${err.message}`, error: true }])
    } finally {
      setLoading(false)
    }
  }

  async function handleReset() {
    await resetConversation(sessionId)
    setSessionId(newSessionId())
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
