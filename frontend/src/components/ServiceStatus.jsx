// Stato dei tre servizi (backend, ChromaDB, data agent): utile in demo e in fase di avvio.
export default function ServiceStatus({ health }) {
  if (!health) return null
  const items = [
    ['Backend', health.backend],
    ['ChromaDB', health.chroma],
    ['Data agent', health.dataAgent],
  ]
  return (
    <div className="service-status">
      {items.map(([label, status]) => (
        <span key={label} className={`status ${status === 'ok' ? 'ok' : 'ko'}`} title={status || 'sconosciuto'}>
          {label}
        </span>
      ))}
    </div>
  )
}
