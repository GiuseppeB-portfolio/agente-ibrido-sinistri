import { memo, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import { MARKDOWN_CON_RICHIAMI } from '../markdown.js'
import { shortSection } from '../sezione.js'
import Citations from './Citations.jsx'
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

// I richiami [^1] del backend diventano link interni, disegnati come numeri cliccabili
const NOTE = '#citazione-'
const conRichiami = (testo, quante) =>
  testo.replace(/\[\^(\d+)\]/g, (tutto, n) => (Number(n) <= quante ? `[${n}](${NOTE}${n})` : ''))

// memo: durante lo streaming i messaggi già completi non si ridisegnano a ogni pezzo di testo
export default memo(function ChatMessage({ message }) {
  const { role, content, charts = [], citazioni = [], steps = [], dallaCache, error } = message
  const isUser = role === 'user'
  const [fontiAperte, setFontiAperte] = useState(false)

  const link = ({ href, children }) => {
    const citazione = href?.startsWith(NOTE) && citazioni[Number(href.slice(NOTE.length)) - 1]
    if (!citazione) return children // un link esterno resta testo semplice
    return (
      <sup>
        <button type="button" className="citation-mark" title={shortSection(citazione.sezione)} onClick={() => setFontiAperte(true)}>
          {children}
        </button>
      </sup>
    )
  }

  return (
    <div className={`message-row ${isUser ? 'from-user' : 'from-assistant'}`}>
      <div className={`message ${isUser ? 'user' : 'assistant'} ${error ? 'error' : ''}`}>
        {!isUser && steps.length > 0 && <ToolSteps steps={steps} />}

        {isUser ? (
          <p>{content}</p>
        ) : (
          <div className="markdown">
            <ReactMarkdown {...MARKDOWN_CON_RICHIAMI} components={{ a: link }}>
              {conRichiami(content, citazioni.length)}
            </ReactMarkdown>
          </div>
        )}

        {citazioni.length > 0 && <Citations citations={citazioni} open={fontiAperte} onToggle={setFontiAperte} />}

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
})
