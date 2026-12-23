import assert from "node:assert/strict";
import fs from "node:fs";
import { test } from "node:test";
import { chunkDocument } from "../src/rag/chunker.js";

test("il chunk conserva il percorso della sezione", () => {
  const [primo, secondo] = chunkDocument("# Manuale\n## Franchigie\nKasko 500 euro.\n## Reclami\n45 giorni.", "m.md");
  assert.equal(primo.metadata.section, "Manuale > Franchigie");
  assert.match(primo.text, /Kasko 500/);
  assert.equal(secondo.metadata.section, "Manuale > Reclami");
  assert.deepEqual([primo.id, secondo.id], ["m.md::0", "m.md::1"]);
});

test("un titolo di livello superiore chiude le sottosezioni", () => {
  const chunks = chunkDocument("# A\n## B\nuno\n# C\ndue", "m.md");
  assert.equal(chunks[1].metadata.section, "C");
});

test("testo senza titoli e documento vuoto", () => {
  assert.equal(chunkDocument("solo testo", "m.txt")[0].metadata.section, "Documento");
  assert.deepEqual(chunkDocument("# Solo un titolo\n", "m.md"), []);
});

test("sezioni lunghe divise con sovrapposizione, senza perdere paragrafi", () => {
  const paragrafi = Array.from({ length: 12 }, (_, i) => `P${i} ` + "x".repeat(300));
  const chunks = chunkDocument("# S\n" + paragrafi.join("\n\n"), "m.md");
  assert.ok(chunks.length > 1);
  assert.ok(chunks.every((c) => c.text.length <= 1200 * 1.5 + 10));
  for (let i = 0; i < 12; i++) assert.ok(chunks.some((c) => c.text.includes(`P${i} `)));
});

test("a capo Windows e Unix danno gli stessi chunk sul manuale vero", () => {
  const manuale = fs.readFileSync(new URL("../../data/knowledge_base/manuale_ufficio_sinistri.md", import.meta.url), "utf-8").replace(/\r\n/g, "\n");
  assert.deepEqual(chunkDocument(manuale, "m"), chunkDocument(manuale.replace(/\n/g, "\r\n"), "m"));
});
