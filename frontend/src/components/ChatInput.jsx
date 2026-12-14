import { useState } from 'react'

export default function ChatInput({ onSend, disabled }) {
  const [text, setText] = useState('')

  function submit(e) {
    e.preventDefault()
    const value = text.trim()
    if (!value || disabled) return
    onSend(value)
    setText('')
  }

  function onKeyDown(e) {
    // Invio per inviare, Maiusc+Invio per andare a capo
    if (e.key === 'Enter' && !e.shiftKey) submit(e)
  }

  return (
    <form className="chat-input" onSubmit={submit}>
      <textarea
        value={text}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={onKeyDown}
        placeholder="Scrivi una domanda su polizze, procedure o dati dei sinistri..."
        rows={1}
        disabled={disabled}
      />
      <button type="submit" disabled={disabled || !text.trim()}>
        Invia
      </button>
    </form>
  )
}
