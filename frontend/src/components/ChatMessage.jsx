import { useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import ToolSteps from './ToolSteps.jsx'

// I grafici vecchi vengono eliminati dal server: una conversazione lasciata aperta può puntare a un file che non c'è più
function Chart({ src }) {
  const [missing, setMissing] = useState(false)
  if (missing) return <p className="message-note">Grafico non più disponibile: ripeti la domanda per rigenerarlo.</p>
  return (
    <a href={src} target="_blank" rel="noreferrer" className="chart-link">
      <img src={src} alt="Grafico generato dall'analisi dei dati" className="chart" loading="lazy" onError={() => setMissing(true)} />
    </a>
  )
}

const quando = (iso) =>
  new Date(iso).toLocaleString('it-IT', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })

export default function ChatMessage({ message }) {
  const { role, content, charts = [], steps = [], dallaCache, error } = message
  const isUser = role === 'user'

  return (
    <div className={`message-row ${isUser ? 'from-user' : 'from-assistant'}`}>
      <div className={`message ${isUser ? 'user' : 'assistant'} ${error ? 'error' : ''}`}>
        {!isUser && steps.length > 0 && <ToolSteps steps={steps} />}

        {isUser ? (
          <p>{content}</p>
        ) : (
          <div className="markdown">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{content}</ReactMarkdown>
          </div>
        )}

        {charts.map((src) => (
          <Chart key={src} src={src} />
        ))}

        {dallaCache && (
          <p className="message-note">
            Risposta già calcolata per la stessa domanda ({quando(dallaCache)}). Per ricalcolarla, ripeti la domanda in questa conversazione.
          </p>
        )}
      </div>
    </div>
  )
}
