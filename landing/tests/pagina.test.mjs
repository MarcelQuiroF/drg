import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import test from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

const root = fileURLToPath(new URL("..", import.meta.url));

// Dibujada en el servidor, la página queda como antes de que llegue el catálogo.
test("mientras carga el catálogo no dice que no hay juegos", async () => {
  const vite = await createServer({ root, logLevel: "silent", server: { middlewareMode: true, hmr: false, ws: false } });
  try {
    const { default: App } = await vite.ssrLoadModule("/src/App.tsx");
    globalThis.window = { location: { hash: "" } };
    const html = renderToStaticMarkup(createElement(App));
    assert.match(html, /Cargando juegos/);
    assert.doesNotMatch(html, /Ningún juego cruza esos caminos/);
    assert.doesNotMatch(html, />0 juegos</);
  } finally {
    delete globalThis.window;
    await vite.close();
  }
});

test("la descripción para buscadores está en español y no promete un número de juegos", async () => {
  const html = await readFile(new URL("../index.html", import.meta.url), "utf8");
  const descriptions = [...html.matchAll(/(?:name="description"|property="og:description") content="([^"]*)"/g)].map((match) => match[1]);
  assert.equal(descriptions.length, 2);
  for (const description of descriptions) {
    assert.match(description, /juegos de mesa/);
    assert.doesNotMatch(description, /\d/);
  }
});
