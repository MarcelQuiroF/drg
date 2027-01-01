import assert from "node:assert/strict";
import test from "node:test";
import { mapMenuItem } from "../src/catalog.ts";

test("la carta muestra bolivianos con dos decimales y conserva precios no numéricos", () => {
  for (const [precio, esperado] of [
    ["50.00", "Bs 50.00"],
    ["0", "Bs 0.00"],
    ["12.5", "Bs 12.50"],
    ["Por confirmar", "Por confirmar"],
  ]) {
    assert.equal(mapMenuItem({ nombre: "Café", precio }).price, esperado);
  }
});
