export default function TypingIndicator() {
  return (
    <div className="message-row from-assistant" aria-live="polite">
      <div className="message assistant typing">
        <span className="dot" />
        <span className="dot" />
        <span className="dot" />
        <span className="typing-label">L'assistente sta ragionando...</span>
      </div>
    </div>
  )
}
