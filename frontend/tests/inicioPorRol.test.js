import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PAGINA_PEDIDOS, paginaDeInicio, usaLaWeb } from '../js/inicioPorRol.js';

// #200: después del login cada rol va a su pantalla, y cocina y cafetería no se quedan con la
// sesión de la web
test('cada rol va a su pantalla de inicio', () => {
    assert.equal(paginaDeInicio('ADMIN'), '/html/indexAdmin.html');
    assert.equal(paginaDeInicio('CAJERO'), '/html/index.html');
    assert.equal(paginaDeInicio('MESERO'), '/html/index.html');
    assert.equal(paginaDeInicio('COCINA'), PAGINA_PEDIDOS);
    assert.equal(paginaDeInicio('CAFETERIA'), PAGINA_PEDIDOS);
    assert.equal(PAGINA_PEDIDOS, '/pedidos/');
});

test('solo cocina y cafetería dejan de usar la web', () => {
    for (const rol of ['ADMIN', 'CAJERO', 'MESERO']) assert.equal(usaLaWeb(rol), true);
    for (const rol of ['COCINA', 'CAFETERIA']) assert.equal(usaLaWeb(rol), false);
});
