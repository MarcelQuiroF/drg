// El menú de la caja al tomar un pedido (#432): la pestaña abierta, o la búsqueda en todo el menú.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { MODO_ENTRADA } from '../js/entrada.js';
import { resultadosDelMenu, datosDeProducto, hayBusqueda, textoHallados } from '../js/menuDeLaCaja.js';

const producto = (nombre, zona, extra) => ({ nombre, zona, precio: '18.00', activado: true, estado: true, ...extra });
const juego = (nombre, extra) => ({
    nombre,
    precio: '10.00',
    jugadores_min: 2,
    jugadores_max: 5,
    activado: true,
    ...extra
});

const catalogo = {
    productos: [
        producto('Brownie', 'COCINA'),
        producto('Cappuccino', 'CAFETERIA'),
        producto('Capuchino frío', 'CAFETERIA'),
        producto('Café agotado', 'CAFETERIA', { estado: false }),
        producto('Café desactivado', 'CAFETERIA', { activado: false })
    ],
    juegos: [juego('Catan'), juego('Azul'), juego('Carcassonne', { activado: false })]
};

const nombres = (opciones) => resultadosDelMenu(catalogo, opciones).map((r) => r.item.nombre);

test('sin texto se ve la pestaña abierta, sin agotados ni desactivados', () => {
    assert.deepEqual(nombres({ pestana: 'comida' }), ['Brownie']);
    assert.deepEqual(nombres({ pestana: 'bebida' }), ['Cappuccino', 'Capuchino frío']);
    assert.deepEqual(nombres({ pestana: 'juego', texto: '   ' }), ['Catan', 'Azul']);
});

test('buscar mira todo el menú desde cualquier pestaña', () => {
    assert.deepEqual(nombres({ pestana: 'comida', texto: 'ca' }), ['Cappuccino', 'Capuchino frío', 'Catan']);
});

test('no distingue mayúsculas ni tildes', () => {
    for (const texto of ['capuchino', 'CAPUCHINO', 'Capuchíno', '  capuchino ']) {
        assert.deepEqual(nombres({ pestana: 'comida', texto }), ['Capuchino frío'], texto);
    }
});

test('un producto agotado no aparece al buscar', () => {
    assert.deepEqual(nombres({ pestana: 'bebida', texto: 'agotado' }), []);
});

test('con entrada por persona la búsqueda no ofrece juegos (RN-24)', () => {
    const modo = { modo_juegos: MODO_ENTRADA };
    assert.deepEqual(nombres({ pestana: 'comida', texto: 'catan', modo }), []);
    assert.deepEqual(nombres({ pestana: 'comida', texto: 'ca', modo }), ['Cappuccino', 'Capuchino frío']);
});

test('cuántos resultados hay, también cuando no hay ninguno', () => {
    assert.equal(textoHallados(5, 'ca'), '5 resultados para «ca» en todo el menú');
    assert.equal(textoHallados(1, ' catan '), '1 resultado para «catan» en todo el menú');
    assert.equal(textoHallados(0, 'xyz'), 'No hay resultados para «xyz» en todo el menú');
    assert.equal(hayBusqueda('  '), false);
});

test('los textos de la tarjeta, en su pestaña y al buscar', () => {
    const cafe = { item: catalogo.productos[1], pestana: 'bebida' };
    assert.deepEqual(datosDeProducto(cafe, false), {
        nombre: 'Cappuccino',
        detalle: '',
        precio: 'Bs 18.00',
        hablado: 'Agregar Cappuccino, Bs 18.00, Bebidas',
        foto: '../assets/productos/default-drink.png',
        dibujo: '../assets/productos/default-drink.png'
    });
    assert.equal(datosDeProducto(cafe, true).detalle, 'Bebidas');

    const catan = { item: catalogo.juegos[0], pestana: 'juego' };
    assert.equal(datosDeProducto(catan, false).detalle, '2 a 5 jugadores');
    assert.equal(datosDeProducto(catan, true).detalle, 'Juego · 2 a 5 jugadores');
    assert.equal(datosDeProducto(catan, true).hablado, 'Agregar Catan, Bs 10.00, Juego');
});

test('un juego sin tamaño lo dice, y uno para una cantidad fija no repite el número', () => {
    const item = juego('Ajedrez', { precio: null, jugadores_min: 2, jugadores_max: 2 });
    const datos = datosDeProducto({ item, pestana: 'juego' }, false);
    assert.equal(datos.precio, 'Sin tamaño');
    assert.equal(datos.detalle, '2 jugadores');
});

test('la tarjeta lleva la foto subida, la del catálogo o el dibujo de su pestaña (#517)', () => {
    const foto = (imagen, pestana) => datosDeProducto({ item: juego('X', { imagen }), pestana }, false).foto;
    assert.equal(foto('/fotos/catan.webp', 'juego'), '/fotos/catan.webp');
    assert.equal(foto('catan.jpg', 'juego'), '../assets/imagenes/catan.jpg');
    assert.equal(foto(null, 'comida'), '../assets/productos/default-burger.png');
    assert.equal(foto('', 'bebida'), '../assets/productos/default-drink.png');
    assert.equal(foto(undefined, 'juego'), '../assets/productos/default-game.png');
});

test('las pestañas se llaman Comida, Bebidas y Juegos, y la tarjeta tiene su foto (#517)', () => {
    const html = readFileSync(new URL('../html/productos.html', import.meta.url), 'utf8');
    for (const texto of [
        '<span>Comida</span>',
        '<span>Bebidas</span>',
        '<span>Juegos</span>',
        'class="foto-producto"',
        'placeholder="Buscar en todo el menú"'
    ]) {
        assert.ok(html.includes(texto), texto);
    }
});
