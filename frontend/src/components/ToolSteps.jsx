import { shortSection } from '../sezione.js'

// Mostra quali strumenti ha scelto l'agente: rende visibile il "ragionamento" del router.
const LABELS = {
  cerca_documenti: 'Documenti',
  analizza_dati: 'Analisi dati',
}

/** ok assente = strumento ancora in corso */
export function Badges({ steps }) {
  return (
    <span className="badges">
      {steps.map((s, i) => (
        <span key={i} className={`badge ${s.tool} ${s.ok === false ? 'failed' : ''} ${s.ok === undefined ? 'running' : ''}`}>
          {LABELS[s.tool] || s.tool}
        </span>
      ))}
    </span>
  )
}

export default function ToolSteps({ steps }) {
  return (
    <details className="tool-steps">
      <summary>
        <Badges steps={steps} />
      </summary>
      <ul>
        {steps.map((s, i) => (
          <li key={i}>
            <strong>{LABELS[s.tool] || s.tool}</strong>: {s.input?.query || s.input?.domanda}
            {s.fonti && <div className="step-detail">Sezioni consultate: {[...new Set(s.fonti.map(shortSection))].join('; ')}</div>}
            {s.errore && <div className="step-detail step-error">{s.errore}</div>}
          </li>
        ))}
      </ul>
    </details>
  )
}
