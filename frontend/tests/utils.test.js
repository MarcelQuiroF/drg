// Pruebas de las funciones de seguridad del frontend (#23). Usan el test runner de Node,
// sin dependencias: `npm run test:frontend` desde la raíz (también corre en el CI).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    escaparHTML,
    urlSegura,
    productoDisponible,
    textoCantidad,
    textoDinero,
    nombreRol,
    textoMesa,
    numeroDeMesa
} from '../js/utils.js';

test('solo se ofrecen productos activos que no estén agotados', () => {
    for (const activado of [true, false]) {
        for (const estado of [true, false]) {
            assert.equal(productoDisponible({ activado, estado }), activado && estado);
        }
    }
});

test('escaparHTML convierte los cinco caracteres especiales de HTML', () => {
    assert.equal(
        escaparHTML(`<a href="x" title='y'>&</a>`),
        '&lt;a href=&quot;x&quot; title=&#39;y&#39;&gt;&amp;&lt;/a&gt;'
    );
});

test('F1 · el nombre de cliente del análisis queda como texto, sin etiqueta', () => {
    const nombre = '<img src=x onerror=alert(1)>';
    const escapado = escaparHTML(nombre);
    assert.equal(escapado, '&lt;img src=x onerror=alert(1)&gt;');
    assert.ok(!escapado.includes('<'));
});

test('escaparHTML sirve dentro de un atributo entre comillas (data-nombre="…")', () => {
    const escapado = escaparHTML('" onmouseover="alert(1)');
    assert.ok(!escapado.includes('"'));
    assert.equal(escapado, '&quot; onmouseover=&quot;alert(1)');
});

test('escaparHTML no cambia un texto normal, con tildes y ñ', () => {
    assert.equal(escaparHTML('Peña Ñandú, mesa 3 (2 personas)'), 'Peña Ñandú, mesa 3 (2 personas)');
});

test('escaparHTML con null, undefined y números', () => {
    assert.equal(escaparHTML(null), '');
    assert.equal(escaparHTML(undefined), '');
    assert.equal(escaparHTML(0), '0');
    assert.equal(escaparHTML(18.5), '18.5');
});

test('escaparHTML escapa también un texto que ya parece escapado: se ve tal como se guardó', () => {
    // "&lt;" guardado como texto tiene que verse como "&lt;", no como "<"
    assert.equal(escaparHTML('&lt;b&gt;'), '&amp;lt;b&amp;gt;');
});

test('urlSegura acepta http y https', () => {
    assert.equal(urlSegura('https://drive.google.com/reglas.pdf'), 'https://drive.google.com/reglas.pdf');
    assert.equal(urlSegura('  http://ejemplo.com  '), 'http://ejemplo.com/');
});

test('urlSegura rechaza javascript:, data: y textos que no son URL', () => {
    assert.equal(urlSegura('javascript:alert(1)'), null);
    assert.equal(urlSegura(' JavaScript:alert(document.cookie)'), null);
    assert.equal(urlSegura('data:text/html,<script>alert(1)</script>'), null);
    assert.equal(urlSegura('reglas del juego'), null);
    assert.equal(urlSegura(''), null);
    assert.equal(urlSegura(null), null);
});

// #428: un solo formato para el dinero, las cantidades y el rol
test('el dinero lleva «Bs» delante y dos decimales, venga como número o como texto', () => {
    assert.equal(textoDinero(104.4), 'Bs 104.40');
    assert.equal(textoDinero('11.6'), 'Bs 11.60');
    assert.equal(textoDinero(null), 'Bs 0.00');
});

test('la cantidad se escribe con «×»', () => {
    assert.equal(textoCantidad(2, 'Cappuccino'), '2 × Cappuccino');
});

test('el rol se muestra con su nombre; uno desconocido sale como viene', () => {
    assert.equal(nombreRol('CAFETERIA'), 'Cafetería');
    assert.equal(nombreRol('ADMIN'), 'Administrador');
    assert.equal(nombreRol('OTRO'), 'OTRO');
    assert.equal(nombreRol(undefined), '');
});

test('la mesa se escribe por su número, con el piso solo si el servidor lo agrega (#521)', () => {
    assert.equal(textoMesa({ id: 9, numero: 1, nombre: 'Ventana', etiqueta: 'Mesa 1' }), 'Mesa 1');
    assert.equal(textoMesa({ numero: 1, etiqueta: 'Mesa 1 · Primer Piso' }), 'Mesa 1 · Primer Piso');
    assert.equal(numeroDeMesa({ numero: 1, etiqueta: 'Mesa 1 · Primer Piso' }), 'Mesa 1');
    // Datos guardados antes de #521: sin etiqueta queda el número, nunca el nombre ni el id
    assert.equal(textoMesa({ id: 9, numero: 3, nombre: 'Ventana' }), 'Mesa 3');
    assert.equal(textoMesa(null), 'Sin mesa');
    assert.equal(textoMesa({ id: 9 }, 'mesa sin dato'), 'mesa sin dato');
});
