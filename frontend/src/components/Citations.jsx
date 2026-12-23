import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { shortSection } from '../sezione.js'

// Testo esatto dei paragrafi citati, restituito dall'API insieme alla risposta: rende verificabili le fonti
export default function Citations({ citations, open, onToggle }) {
  return (
    <details className="citations" open={open} onToggle={(e) => onToggle(e.currentTarget.open)}>
      <summary>Fonti citate ({citations.length})</summary>
      <ol>
        {citations.map((c, i) => (
          <li key={i}>
            <strong>{shortSection(c.sezione)}</strong> <span className="step-detail">{c.documento}</span>
            <blockquote className="markdown">
              <ReactMarkdown remarkPlugins={[remarkGfm]}>{c.testo}</ReactMarkdown>
            </blockquote>
          </li>
        ))}
      </ol>
    </details>
  )
}
