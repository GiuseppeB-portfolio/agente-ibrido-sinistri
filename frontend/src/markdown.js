import remarkGfm from 'remark-gfm'

// Il testo può contenere brani di documenti, quindi non è fidato. Un'immagine esterna verrebbe scaricata
// da sola, portando dati fuori nell'indirizzo; un link potrebbe essere un'esca. I grafici non passano da qui.
export const MARKDOWN = { remarkPlugins: [remarkGfm], disallowedElements: ['img', 'a'], unwrapDisallowed: true }

/** Come sopra, ma con i link passati a components.a: servono per i richiami alle citazioni. */
export const MARKDOWN_CON_RICHIAMI = { ...MARKDOWN, disallowedElements: ['img'] }
