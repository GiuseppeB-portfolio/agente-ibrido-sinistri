import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import ToolSteps from './ToolSteps.jsx'

export default function ChatMessage({ message }) {
  const { role, content, charts = [], steps = [], error } = message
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
          <a key={src} href={src} target="_blank" rel="noreferrer" className="chart-link">
            <img src={src} alt="Grafico generato dall'analisi dei dati" className="chart" loading="lazy" />
          </a>
        ))}
      </div>
    </div>
  )
}
