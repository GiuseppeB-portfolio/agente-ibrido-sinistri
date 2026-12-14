// Suddivide un documento Markdown/testo in chunk, rispettando le sezioni (titoli #, ##, ###).
// Ogni chunk conserva il percorso della sezione, utile per citare la fonte nella risposta.

const MAX_CHARS = 1200;
const OVERLAP_CHARS = 150;

export function chunkDocument(text, source) {
  const lines = text.replace(/\r\n/g, "\n").split("\n");
  const sections = [];
  const headingStack = [];
  let buffer = [];

  const flush = () => {
    const body = buffer.join("\n").trim();
    if (body) sections.push({ section: headingStack.filter(Boolean).join(" > ") || "Documento", body });
    buffer = [];
  };

  for (const line of lines) {
    const match = line.match(/^(#{1,3})\s+(.*)$/);
    if (match) {
      flush();
      const level = match[1].length;
      headingStack[level - 1] = match[2].trim();
      headingStack.length = level;
    } else {
      buffer.push(line);
    }
  }
  flush();

  const chunks = [];
  for (const { section, body } of sections) {
    for (const piece of splitBySize(body)) {
      chunks.push({
        id: `${source}::${chunks.length}`,
        text: `${section}\n\n${piece}`,
        metadata: { source, section, chunk_index: chunks.length },
      });
    }
  }
  return chunks;
}

function splitBySize(text) {
  if (text.length <= MAX_CHARS) return [text];
  const paragraphs = text.split(/\n\s*\n/);
  const pieces = [];
  let current = "";
  for (const p of paragraphs) {
    if ((current + "\n\n" + p).length > MAX_CHARS && current) {
      pieces.push(current.trim());
      current = current.slice(-OVERLAP_CHARS) + "\n\n" + p;
    } else {
      current = current ? current + "\n\n" + p : p;
    }
  }
  if (current.trim()) pieces.push(current.trim());
  // paragrafi singoli troppo lunghi: taglio netto con sovrapposizione
  return pieces.flatMap((piece) => {
    if (piece.length <= MAX_CHARS * 1.5) return [piece];
    const out = [];
    for (let i = 0; i < piece.length; i += MAX_CHARS - OVERLAP_CHARS) out.push(piece.slice(i, i + MAX_CHARS));
    return out;
  });
}
