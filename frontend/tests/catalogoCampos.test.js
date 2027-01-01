// Campos del catálogo de la landing (#220): lógica del formulario del panel.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    cuerpoDelFormulario,
    filtrarCatalogo,
    textoDeLoQueFalta,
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
    const imagen = '/fotos/ejemplo.webp';
    assert.deepEqual(campoImagen('data:image/png;base64,AAAA', true), {});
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

const ITEMS = [
    { nombre: 'Brownie', category: 'COCINA', activado: true },
    { nombre: 'Café', category: 'CAFETERIA', activado: false },
    { nombre: 'Catan', category: 'JUEGO', activado: true }
];
const nombres = (filtro) => filtrarCatalogo(ITEMS, filtro).map((i) => i.nombre);

test('el área, Mostrar y la búsqueda se combinan (#448)', () => {
    assert.deepEqual(nombres({}), ['Brownie', 'Catan']);
    assert.deepEqual(nombres({ estado: 'inactive' }), ['Café']);
    assert.deepEqual(nombres({ tipo: 'JUEGO', estado: 'all', busqueda: ' CAT ' }), ['Catan']);
    assert.deepEqual(nombres({ tipo: 'COCINA', busqueda: 'catan' }), []);
});

test('se nombra solo lo que falta (#448)', () => {
    const completo = { nombre: 'Catan', precio: '10', tamano: '1', duracion: '30' };
    assert.equal(textoDeLoQueFalta(false, completo), '');
    assert.equal(textoDeLoQueFalta(true, completo), '');
    assert.equal(textoDeLoQueFalta(false, { ...completo, precio: '' }), 'Falta el precio.');
    assert.equal(textoDeLoQueFalta(false, { nombre: ' ', precio: '' }), 'Faltan el nombre y el precio.');
    assert.equal(textoDeLoQueFalta(true, { ...completo, tamano: '' }), 'Elige un tamaño.');
    assert.equal(textoDeLoQueFalta(true, { ...completo, nombre: '', tamano: '' }), 'Falta el nombre. Elige un tamaño.');
    assert.equal(textoDeLoQueFalta(true, { ...completo, duracion: '' }), 'Falta la duración.');
});

const ESCRITO = {
    queEs: 'COCINA',
    nombre: ' Brownie ',
    precio: '26',
    descripcion: '',
    categorias: [3],
    activado: true
};

test('el cuerpo lleva lo elegido en «Estado» y, al editar sin foto nueva, no manda la imagen (#520)', () => {
    assert.deepEqual(cuerpoDelFormulario(ESCRITO, true), {
        nombre: 'Brownie',
        categorias: [3],
        activado: true,
        descripcion: null,
        precio: 26,
        zona: 'COCINA'
    });
    for (const queEs of ['JUEGO', 'COCINA']) {
        assert.equal(cuerpoDelFormulario({ ...ESCRITO, queEs, activado: false }, false).activado, false);
        assert.equal(cuerpoDelFormulario({ ...ESCRITO, queEs, activado: false }, true).activado, false);
    }
    assert.equal(cuerpoDelFormulario(ESCRITO, false).imagen, null);
    for (const queEs of ['JUEGO', 'COCINA'])
        assert.equal(cuerpoDelFormulario({ ...ESCRITO, queEs, imagen: '/fotos/a.jpg' }, true).imagen, '/fotos/a.jpg');
});

test('un juego sin duración mínima la manda vacía, no 0, y no lleva precio (#448)', () => {
    const juego = cuerpoDelFormulario(
        {
            ...ESCRITO,
            queEs: 'JUEGO',
            tamano: '2',
            jugadoresMin: '1',
            jugadoresMax: '4',
            duracion: '30',
            tiempoMinimo: '',
            edadMinima: '',
            dificultad: '',
            enlace: ''
        },
        true
    );
    assert.equal(juego.tiempo_partida_min, null);
    assert.equal(juego.tiempo_partida, 30);
    assert.equal(juego.tamano_id, 2);
    assert.equal('precio' in juego, false);
    assert.equal('zona' in juego, false);
});
