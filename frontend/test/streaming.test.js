import assert from 'node:assert/strict'
import { afterEach, mock, test } from 'node:test'
import { sendMessage } from '../src/api.js'
import { INIZIO, aggiorna, descrivi } from '../src/attesa.js'

afterEach(() => mock.restoreAll())

/** fetch finto: il flusso arriva in pezzi di `misura` byte, anche a metà di una lettera accentata. */
function rispondi(testo, { misura = 7, status = 200, cade = false } = {}) {
  const byte = new TextEncoder().encode(testo)
  const body = new ReadableStream({
    start(c) {
      for (let i = 0; i < byte.length; i += misura) c.enqueue(byte.slice(i, i + misura))
      if (!cade) c.close()
    },
    pull(c) {
      if (cade) c.error(new TypeError('network error'))
    },
  })
  mock.method(globalThis, 'fetch', async () => new Response(body, { status }))
}
const sse = (evento, dati) => `event: ${evento}\ndata: ${JSON.stringify(dati)}\n\n`

test('eventi spezzati in punti qualsiasi, a capo e accenti compresi', async () => {
  for (const misura of [1, 7, 1000]) {
    rispondi(sse('testo', { delta: 'È così:\n\n' }) + ': attesa\n\n' + sse('testo', { delta: '- 500 €' }) + sse('fine', { reply: 'ok' }), { misura })
    const ricevuti = []
    assert.deepEqual(await sendMessage('d', null, (evento, dati) => ricevuti.push([evento, dati.delta])), { reply: 'ok' })
    assert.deepEqual(ricevuti, [['testo', 'È così:\n\n'], ['testo', '- 500 €']])
    mock.restoreAll()
  }
})

test('evento di errore, con il codice della richiesta', async () => {
  rispondi(sse('testo', { delta: 'Il totale' }) + sse('errore', { error: 'Sovraccarico.', requestId: '12345678-abcd' }))
  await assert.rejects(sendMessage('d', null, () => {}), { message: 'Sovraccarico. (codice richiesta: 12345678)' })
})

test('sessione scaduta: errore HTTP con il suo stato', async () => {
  rispondi(JSON.stringify({ error: 'Scaduta.' }), { status: 410 })
  await assert.rejects(sendMessage('d', 's', () => {}), { message: 'Scaduta.', status: 410 })
})

test('flusso interrotto: errore, non una risposta a metà', async () => {
  for (const cade of [false, true]) {
    rispondi(sse('testo', { delta: 'Il totale' }), { cade })
    await assert.rejects(sendMessage('d', null, () => {}), /si è interrotta/)
    mock.restoreAll()
  }
})

test("messaggi di attesa durante una domanda ibrida in due turni", () => {
  let a = INIZIO
  const poi = (evento, dati) => descrivi((a = aggiorna(a, evento, dati)))
  assert.equal(descrivi(a), 'Sto ragionando...')
  assert.equal(poi('testo', { delta: 'Controllo la regola.' }), 'Sto scrivendo...')
  assert.equal(poi('strumenti', { nomi: ['cerca_documenti', 'analizza_dati'] }), 'Sto cercando nei documenti e analizzando i dati...')
  assert.equal(a.testo, '') // il testo prima degli strumenti era provvisorio
  assert.equal(poi('strumento', { indice: 0, ok: true }), 'Sto analizzando i dati...')
  assert.equal(poi('strumento', { indice: 1, ok: false }), 'Sto preparando la risposta...')
  assert.equal(poi('strumenti', { nomi: ['analizza_dati'] }), 'Sto analizzando i dati...')
  poi('strumento', { indice: 0, ok: true })
  assert.deepEqual(a.strumenti.map((s) => s.ok), [true, false, true])
})
