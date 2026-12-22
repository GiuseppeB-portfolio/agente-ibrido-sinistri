import assert from "node:assert/strict";
import { test } from "node:test";
import { tools } from "../src/tools/definitions.js";

test("lo schema inviato a Claude deriva da zod ed è completo", () => {
  const dati = tools.find((t) => t.name === "analizza_dati").input_schema;
  assert.equal(dati.type, "object");
  assert.deepEqual(dati.required, ["domanda", "grafico"]);
  assert.equal(dati.properties.grafico.type, "boolean");
  assert.ok(dati.properties.domanda.description);
  assert.ok(tools.every((t) => t.description && !("$schema" in t.input_schema)));
});
