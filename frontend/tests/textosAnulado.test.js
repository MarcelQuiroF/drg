// Donde el botón dice «Anular», la marca y el filtro dicen lo mismo (#545). Pisos y mesas siguen con «Desactivar».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const leer = (ruta) => readFileSync(new URL(`../${ruta}`, import.meta.url), 'utf8');

for (const [pantalla, modulo] of [
    ['admin-productos', 'adminProductos'],
    ['admin-empleados', 'adminEmpleados']
]) {
    test(`${pantalla}: la marca dice «Anulado» y el filtro, «Anulados»`, () => {
        assert.match(leer(`html/${pantalla}.html`), /<option value="inactive">Anulados<\/option>/);
        const codigo = leer(`js/modules/${modulo}.js`);
        assert.ok(codigo.includes("'Anulado'"));
        assert.ok(!codigo.includes("'Desactivado'"));
    });
}

test('pisos y mesas siguen con «Inactivos» y «Desactivado»', () => {
    assert.match(leer('html/admin-espacio.html'), /<option value="inactive">Inactivos<\/option>/);
    assert.ok(leer('js/modules/adminEspacio.js').includes("'Desactivado'"));
});
