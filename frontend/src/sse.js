// Lettura di un flusso Server-Sent Events da fetch. EventSource non va bene: fa solo richieste GET.

/** Genera { evento, dati } per ogni evento, anche se arriva spezzato in più parti. I commenti (": attesa") si ignorano. */
export async function* leggiEventi(body) {
  const lettore = body.pipeThrough(new TextDecoderStream()).getReader()
  let resto = ''
  while (true) {
    const { value, done } = await lettore.read()
    if (done) return
    const blocchi = (resto + value).split('\n\n')
    resto = blocchi.pop() // incompleto: il seguito arriva con la prossima lettura
    for (const blocco of blocchi) {
      const [, evento, dati] = blocco.match(/^event: (.+)\ndata: (.+)$/) ?? []
      if (evento) yield { evento, dati: JSON.parse(dati) }
    }
  }
}
