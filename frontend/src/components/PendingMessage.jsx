import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { descrivi } from '../attesa.js'
import { Badges } from './ToolSteps.jsx'

// Risposta in arrivo: strumenti già scelti, testo ricevuto fin qui e cosa sta facendo l'assistente
export default function PendingMessage({ attesa }) {
  return (
    <div className="message-row from-assistant">
      <div className="message assistant">
        {attesa.strumenti.length > 0 && <div className="tool-steps"><Badges steps={attesa.strumenti} /></div>}
        {attesa.testo && (
          <div className="markdown">
            <ReactMarkdown remarkPlugins={[remarkGfm]}>{attesa.testo}</ReactMarkdown>
          </div>
        )}
        <div className="typing">
          <span className="dot" />
          <span className="dot" />
          <span className="dot" />
          <span className="typing-label" role="status">{descrivi(attesa)}</span>
        </div>
      </div>
    </div>
  )
}
