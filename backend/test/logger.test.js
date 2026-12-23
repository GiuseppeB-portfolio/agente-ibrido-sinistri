import assert from "node:assert/strict";
import { test } from "node:test";
import { conRichiesta, creaLogger } from "../src/logger.js";

const raccogli = (opzioni) => {
  const righe = [];
  return { righe, log: creaLogger({ ...opzioni, scrivi: (r) => righe.push(r) }) };
};

test("ogni riga è JSON, con livello e ID della richiesta", async () => {
  const { righe, log } = raccogli();
  await conRichiesta("abc", async () => {
    await Promise.resolve();
    log.info("prova", { ms: 3, errore: new Error("boom") });
  });
  const voce = JSON.parse(righe[0]);
  assert.deepEqual([voce.livello, voce.requestId, voce.evento, voce.ms, voce.errore.messaggio], ["info", "abc", "prova", 3, "boom"]);
});

test("richieste contemporanee non si scambiano l'ID", async () => {
  const { righe, log } = raccogli();
  await Promise.all(["a", "b"].map((id, i) => conRichiesta(id, async () => {
    await new Promise((r) => setTimeout(r, 10 - i * 5));
    log.info(id);
  })));
  for (const r of righe.map((x) => JSON.parse(x))) assert.equal(r.requestId, r.evento);
});

test("il livello filtra i messaggi", () => {
  const { righe, log } = raccogli({ livello: "warn" });
  log.debug("a"); log.info("b"); log.warn("c"); log.error("d");
  assert.deepEqual(righe.map((r) => JSON.parse(r).evento), ["c", "d"]);
});

test("un a capo nei dati non crea una riga di log falsa", () => {
  const { righe, log } = raccogli();
  log.info("domanda", { testo: 'ciao\n{"livello":"error"}' });
  assert.equal(righe[0].includes("\n"), false);
});

test("valori non ammessi", () => {
  assert.throws(() => creaLogger({ livello: "tutto" }), /LOG_LEVEL/);
  assert.throws(() => creaLogger({ formato: "xml" }), /LOG_FORMAT/);
});
