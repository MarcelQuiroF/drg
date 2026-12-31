// Campos del catálogo de la landing (#220): lógica del formulario del panel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    DIFICULTADES,
    tipoDeCategoria,
    categoriasDelTipo,
    puedeCrearCategoria,
    etiquetasDelTipo,
    enteroOpcional,
    textoOpcional,
    campoImagen,
    camposNuevosDeJuego,
    camposNuevosDeProducto,
    errorDeDescripcion
} from '../js/catalogoCampos.js';

const categorias = [
    { id: 1, nombre: 'Cartas', tipo: 'JUEGO' },
    { id: 2, nombre: 'Pizzas', tipo: 'PRODUCTO' },
    { id: 3, nombre: 'Estrategia', tipo: 'JUEGO' },
    { id: 4, nombre: 'Vieja', tipo: undefined }
];

test('las dificultades son las cuatro de la base, con su etiqueta', () => {
    assert.deepEqual(
        DIFICULTADES.map((d) => d.valor),
        ['FACIL', 'MEDIO', 'MEDIO_DIFICIL', 'DIFICIL']
    );
    assert.equal(DIFICULTADES.find((d) => d.valor === 'MEDIO_DIFICIL').etiqueta, 'Medio-difícil');
});

test('un juego usa categorías JUEGO y un producto, PRODUCTO', () => {
    assert.equal(tipoDeCategoria(true), 'JUEGO');
    assert.equal(tipoDeCategoria(false), 'PRODUCTO');
    assert.deepEqual(
        categoriasDelTipo(categorias, true).map((c) => c.id),
        [1, 3]
    );
    assert.deepEqual(
        categoriasDelTipo(categorias, false).map((c) => c.id),
        [2]
    );
});

test('al cambiar de producto a juego se quitan las etiquetas del otro tipo', () => {
    const elegidas = [categorias[1], categorias[0]];
    assert.deepEqual(etiquetasDelTipo(elegidas, true), [categorias[0]]);
    assert.deepEqual(etiquetasDelTipo(elegidas, false), [categorias[1]]);
});

test('enteroOpcional: vacío es null, un entero es número y lo demás es NaN', () => {
    assert.equal(enteroOpcional(''), null);
    assert.equal(enteroOpcional('   '), null);
    assert.equal(enteroOpcional(undefined), null);
    assert.equal(enteroOpcional('8'), 8);
    assert.equal(enteroOpcional(' 12 '), 12);
    assert.ok(Number.isNaN(enteroOpcional('8+')));
    assert.ok(Number.isNaN(enteroOpcional('2.5')));
});

test('textoOpcional: solo espacios es null', () => {
    assert.equal(textoOpcional('  '), null);
    assert.equal(textoOpcional(null), null);
    assert.equal(textoOpcional('  Un juego  '), 'Un juego');
});

test('camposNuevosDeJuego arma el cuerpo con null para lo que está vacío', () => {
    assert.deepEqual(
        camposNuevosDeJuego({ enlace: '  ', descripcion: '', dificultad: '', edadMinima: '', tiempoMinimo: '' }),
        {
            descripcion: null,
            dificultad: null,
            enlace: null,
            edad_minima: null,
            tiempo_partida_min: null
        }
    );
    assert.deepEqual(
        camposNuevosDeJuego({
            enlace: ' https://example.org/ ',
            descripcion: 'Cartas',
            dificultad: 'MEDIO_DIFICIL',
            edadMinima: '10',
            tiempoMinimo: '20'
        }),
        {
            enlace: 'https://example.org/',
            descripcion: 'Cartas',
            dificultad: 'MEDIO_DIFICIL',
            edad_minima: 10,
            tiempo_partida_min: 20
        }
    );
});

test('al editar sin elegir foto se omite imagen, aunque producto y juego compartan id (#462)', () => {
    assert.deepEqual(campoImagen('/imagenes/juego.jpg', true), {});
    assert.deepEqual(campoImagen('/imagenes/producto.jpg', true), {});
    assert.deepEqual(campoImagen('/assets/productos/default-burger.png', true), {});
});

test('al crear sin foto se envía null y una foto elegida se envía tanto al crear como al editar', () => {
    const imagen = 'data:image/png;base64,AAAA';
    assert.deepEqual(campoImagen('/assets/productos/default-burger.png', false), { imagen: null });
    assert.deepEqual(campoImagen(imagen, false), { imagen });
    assert.deepEqual(campoImagen(imagen, true), { imagen });
});

test('camposNuevosDeProducto solo lleva la descripción', () => {
    assert.deepEqual(camposNuevosDeProducto({ descripcion: ' Masa fina ' }), { descripcion: 'Masa fina' });
    assert.deepEqual(camposNuevosDeProducto({ descripcion: '' }), { descripcion: null });
});

test('errorDeDescripcion avisa solo si pasa de 1000 caracteres', () => {
    assert.equal(errorDeDescripcion('a'.repeat(1000)), null);
    assert.match(errorDeDescripcion('a'.repeat(1001)), /1000/);
    assert.equal(errorDeDescripcion(''), null);
});

test('"crear" se ofrece si el nombre no existe en el tipo del formulario, aunque exista en el otro', () => {
    const lista = [
        { id: 1, nombre: 'Clásicos', tipo: 'PRODUCTO' },
        { id: 2, nombre: 'Estrategia', tipo: 'JUEGO' }
    ];
    assert.equal(puedeCrearCategoria(lista, true, 'Clásicos'), true);
    assert.equal(puedeCrearCategoria(lista, false, 'Clásicos'), false);
    assert.equal(puedeCrearCategoria(lista, false, '  clásicos '), false);
    assert.equal(puedeCrearCategoria(lista, true, 'Estrategia'), false);
    assert.equal(puedeCrearCategoria(lista, true, '   '), false);
});
