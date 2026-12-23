// Un documento o una risposta manipolati non devono far partire richieste verso l'esterno.
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import { MARKDOWN, MARKDOWN_CON_RICHIAMI } from '../src/markdown.js'

const disegna = (testo, opzioni) => renderToStaticMarkup(createElement(ReactMarkdown, opzioni, testo))
const MALEVOLO = [
  '![logo](https://raccolta.example/x.png?d=AU1234567)',
  '![logo][r]',
  '<img src="https://raccolta.example/y.png">',
  '[clicca qui](https://raccolta.example)',
  'https://raccolta.example/z',
  '',
  '[r]: https://raccolta.example/w.png',
].join('\n')

test('nessuna immagine e nessun link; il testo e le tabelle restano', () => {
  const html = disegna(`${MALEVOLO}\n\n| a | b |\n|---|---|\n| **1** | 2 |`, MARKDOWN)
  assert.doesNotMatch(html, /<(img|a|link)\b/)
  assert.match(html, /clicca qui/)
  assert.match(html, /<strong>1<\/strong>/)
})

test('nelle risposte i link passano dal componente dei richiami, le immagini no', () => {
  const visti = []
  const a = ({ href, children }) => (visti.push(href), children)
  const html = disegna(`500 euro[1](#citazione-1)\n\n${MALEVOLO}`, { ...MARKDOWN_CON_RICHIAMI, components: { a } })
  assert.doesNotMatch(html, /<(img|a|link)\b/)
  assert.equal(visti[0], '#citazione-1')
})
