// Pantallas de cocina y cafetería (RF-64, #406, #423): pestañas por estado, totales, "Todo listo" y "Entregado" con
// líneas que fallan o que otra persona ya movió. La lógica va sin DOM; el servidor de las pruebas repite las reglas de
// POST /comandas/:id/preparar y /entregar (backend/src/services/comandaService.js).
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { crearCocina } from '../pedidos/cocina.js';
import {
    comandasDe,
    conContadores,
    lineasParaMover,
    MINUTOS_COLOR,
    moverComanda,
    nivelEspera,
    PASOS,
    pasoInverso,
    peticionDe,
    textoHecho,
    textoMinutos,
    textoResultado,
    totalesPorProducto,
    yaSeMovio
} from '../pedidos/logica.js';
import { PASO_DE_ENTREGA, PASOS_DE_PREPARACION } from '../../backend/src/config/estadosComanda.js';

const HORA = Date.UTC(2026, 11, 24, 20, 0);
const linea = (id, nombre, contadores = {}, otros = {}) => {
    const unidades = { pendiente: 0, preparando: 0, listo: 0, entregado: 0, ...contadores };
    return {
        id,
        orden_id: 1,
        mesa: { id: 1, nombre: 'Mesa 1', numero: 1 },
        producto: { id: 100 + id, nombre, zona: 'COCINA' },
        comentario: null,
        cantidad: Object.values(unidades).reduce((a, b) => a + b, 0),
        ...unidades,
        pedido_en: new Date(HORA).toISOString(),
        orden_pagada: false,
        ...otros
    };
};

// ---- Pestañas y tiempos ----

test('cada comanda sale en la pestaña de sus unidades, lo más antiguo arriba', () => {
    const despues = {
        orden_id: 2,
        mesa: { id: 2, nombre: 'Mesa 2', numero: 2 },
        pedido_en: new Date(HORA + 60_000).toISOString()
    };
    const lineas = [
        linea(9, 'Sandwich', { pendiente: 1 }, despues),
        linea(1, 'Pizza', { pendiente: 1, preparando: 1 }),
        linea(2, 'Tostada', { preparando: 1 }),
        linea(3, 'Tiamat', { listo: 1 }),
        linea(4, 'Sopa', { entregado: 1 })
    ];
    const ids = (pestana) => comandasDe(lineas, pestana).map((comanda) => comanda.lineas.map(({ id }) => id));
    assert.deepEqual(ids('hacer'), [[1], [9]]);
    // Lo que ya salió sigue a la vista mientras falte algo de esa comanda
    assert.deepEqual(ids('haciendo'), [[1, 2, 3]]);
    assert.deepEqual(ids('listos'), [[3]]);
    assert.deepEqual(comandasDe([linea(3, 'Tiamat', { listo: 1 })], 'haciendo'), []);
    // La lista de la consulta no se toca: la usan las otras pestañas
    assert.equal(lineas[0].id, 9);
});

test('dos pedidos de la misma mesa son dos tarjetas, y cada botón mueve solo la suya', () => {
    const lineas = [
        linea(1, 'Pizza', { pendiente: 1 }),
        linea(2, 'Pizza', { pendiente: 2 }, { pedido_en: new Date(HORA + 300_000).toISOString(), orden_pagada: true })
    ];
    const comandas = comandasDe(lineas, 'hacer');
    assert.deepEqual(
        comandas.map(({ id, pagada }) => [id, pagada]),
        [
            [1, false],
            [2, true]
        ]
    );
    assert.deepEqual(
        lineasParaMover(comandas[1].lineas, PASOS.empezar).map(({ id, cantidad }) => [id, cantidad]),
        [[2, 2]]
    );
});

test('la espera cambia de color con los minutos de prueba, y pasa a horas después de 60', () => {
    const { aviso, atraso } = MINUTOS_COLOR;
    assert.ok(aviso < atraso);
    assert.deepEqual([0, aviso - 1, aviso, atraso - 1, atraso, 90].map(nivelEspera), [
        'normal',
        'normal',
        'aviso',
        'aviso',
        'atraso',
        'atraso'
    ]);
    assert.deepEqual([0, 59, 60, 125].map(textoMinutos), ['0 min', '59 min', '1 h 00 min', '2 h 05 min']);
});

// ---- Totales ----

test('los totales juntan el mismo producto de varias mesas y separan lo que tiene comentario', () => {
    const draco = { id: 7, nombre: 'Draco clásica', zona: 'COCINA' };
    const en = (numero) => ({ orden_id: numero, mesa: { id: numero, numero, nombre: `Mesa ${numero}` } });
    const lineas = [
        linea(1, 'Sandwich', { pendiente: 1 }, en(4)),
        linea(2, '', { pendiente: 2 }, { ...en(3), producto: draco }),
        linea(3, '', { preparando: 2 }, { ...en(6), producto: draco }),
        linea(4, '', { pendiente: 1 }, { ...en(6), producto: draco, comentario: 'Sin cebolla' }),
        // Lo que ya salió no se vuelve a hacer
        linea(5, '', { listo: 3, entregado: 1 }, { ...en(1), producto: draco }),
        linea(6, 'Sopa', { listo: 1 }, en(1))
    ];
    const totales = totalesPorProducto(lineas);
    assert.deepEqual(
        totales.map(({ nombre, cantidad }) => [nombre, cantidad]),
        [
            ['Draco clásica', 5],
            ['Sandwich', 1]
        ]
    );
    assert.deepEqual(totales[0].mesas, [
        { mesa: 'Mesa 3', comentario: '', cantidad: 2 },
        { mesa: 'Mesa 6', comentario: '', cantidad: 2 },
        { mesa: 'Mesa 6', comentario: 'Sin cebolla', cantidad: 1 }
    ]);
    assert.deepEqual(totalesPorProducto([]), []);
});

test('dos productos distintos con el mismo nombre no se suman, y dos órdenes de una mesa sí', () => {
    const agua = (id) => ({ id, nombre: 'Agua', zona: 'CAFETERIA' });
    const totales = totalesPorProducto([
        linea(1, '', { pendiente: 1 }, { producto: agua(1) }),
        linea(2, '', { pendiente: 1 }, { producto: agua(1), orden_id: 2 }),
        linea(3, '', { pendiente: 1 }, { producto: agua(2) })
    ]);
    assert.deepEqual(
        totales.map(({ id, cantidad, mesas }) => [id, cantidad, mesas.length]),
        [
            [1, 2, 1],
            [2, 1, 1]
        ]
    );
});

// ---- Mover una comanda ----

test('la pantalla y su Deshacer solo piden pasos que el servidor acepta', () => {
    for (const paso of Object.values(PASOS)) {
        for (const pedido of [paso, pasoInverso(paso)]) {
            const { desde, hacia } = pedido;
            const { ruta, datos } = peticionDe(pedido, { id: 7, cantidad: 2 });
            if (ruta === '/comandas/7/entregar') {
                const deLista = datos.deshacer ? [hacia, desde] : [desde, hacia];
                assert.deepEqual(deLista, [...PASO_DE_ENTREGA]);
                assert.equal(datos.cantidad, 2);
                continue;
            }
            assert.equal(ruta, '/comandas/7/preparar');
            assert.deepEqual(datos, { desde, hacia, cantidad: 2 });
            assert.ok(
                PASOS_DE_PREPARACION.some(([de, a]) => de === desde && a === hacia),
                `${desde} → ${hacia}`
            );
        }
    }
    assert.deepEqual(peticionDe(PASOS.entregar, { id: 7, cantidad: 2 }), {
        ruta: '/comandas/7/entregar',
        datos: { cantidad: 2 }
    });
    assert.deepEqual(peticionDe(pasoInverso(PASOS.entregar), { id: 7, cantidad: 2 }), {
        ruta: '/comandas/7/entregar',
        datos: { cantidad: 2, deshacer: true }
    });
});

// Como POST /comandas/:id/preparar: mueve las unidades solo si alcanzan; si no, 409 con los contadores de ahora
function servidorFalso(lineas) {
    const estado = new Map(lineas.map((fila) => [fila.id, { ...fila }]));
    const fallas = new Map();
    const pedidas = [];
    const mover = (paso) =>
        async function moverUna({ id, cantidad }) {
            pedidas.push(id);
            await null;
            if (fallas.has(id)) throw Object.assign(new Error('Falla'), fallas.get(id));
            const fila = estado.get(id);
            if (!fila) throw Object.assign(new Error('No existe'), { estado: 404, codigo: 'COMANDA_NO_EXISTE' });
            const [de, a] = [paso.desde.toLowerCase(), paso.hacia.toLowerCase()];
            if (fila[de] < cantidad) {
                const { pendiente, preparando, listo, entregado } = fila;
                throw Object.assign(new Error('La comanda cambió'), {
                    estado: 409,
                    codigo: 'COMANDA_CAMBIO',
                    comanda: { cantidad: fila.cantidad, pendiente, preparando, listo, entregado }
                });
            }
            fila[de] -= cantidad;
            fila[a] += cantidad;
            return { comanda: { ...fila } };
        };
    return {
        estado,
        fallas,
        pedidas,
        tocar: (vistas, paso, seguir) => moverComanda(vistas, paso, mover(paso), seguir)
    };
}

const comanda = () => [
    linea(1, 'Tiamat', { preparando: 2 }),
    linea(2, 'Tostada', { preparando: 1 }),
    linea(3, 'Draco', { preparando: 1 })
];
const nombres = (lineas) => lineas.map(({ nombre }) => nombre);
const texto = (resultado, paso = PASOS.listo) => textoResultado('Mesa 1', resultado, paso.textos);

test('"Todo listo" marca la comanda entera, de a una línea, y se puede deshacer', async () => {
    const servidor = servidorFalso(comanda());
    const vistas = lineasParaMover(comanda(), PASOS.listo);
    const resultado = await servidor.tocar(vistas, PASOS.listo);
    assert.deepEqual(servidor.pedidas, [1, 2, 3]);
    assert.equal(texto(resultado), '');
    assert.equal(textoHecho('Mesa 1', PASOS.listo, resultado.hechas), 'Mesa 1: 4 productos marcados listos');
    assert.equal(
        textoHecho('Mesa 1', PASOS.empezar, resultado.hechas.slice(1, 2)),
        'Mesa 1: 1 producto pasó a Haciendo'
    );
    const alDia = conContadores(comanda(), resultado.contadores);
    assert.deepEqual(comandasDe(alDia, 'haciendo'), []);
    assert.equal(comandasDe(alDia, 'listos')[0].lineas.length, 3);

    const vuelta = resultado.hechas.map((item) => ({ ...item, antes: resultado.contadores.get(item.id) }));
    const deshecho = await servidor.tocar(vuelta, pasoInverso(PASOS.listo));
    assert.equal(deshecho.hechas.length, 3);
    assert.deepEqual([servidor.estado.get(1).preparando, servidor.estado.get(1).listo], [2, 0]);
});

test('"Todo listo" no toca lo que ya salió ni lo que nadie empezó', () => {
    const mezcla = [linea(1, 'Tiamat', { pendiente: 1, preparando: 2, listo: 1 }), linea(2, 'Tostada', { listo: 1 })];
    assert.deepEqual(
        lineasParaMover(mezcla, PASOS.listo).map(({ id, cantidad }) => [id, cantidad]),
        [[1, 2]]
    );
});

test('si una línea falla, las demás quedan marcadas y se avisa cuál falló', async () => {
    const servidor = servidorFalso(comanda());
    // El mesero quitó una línea y otra se devolvió a "Por hacer" mientras tanto
    servidor.estado.delete(2);
    Object.assign(servidor.estado.get(3), { pendiente: 1, preparando: 0 });
    const resultado = await servidor.tocar(lineasParaMover(comanda(), PASOS.listo), PASOS.listo);
    assert.deepEqual(servidor.pedidas, [1, 2, 3]);
    assert.equal(servidor.estado.get(1).listo, 2);
    assert.equal(
        texto(resultado),
        'Mesa 1. No se marcó listo: Tostada (ya no está en la orden), Draco (cambió mientras tanto). Lo demás quedó listo.'
    );
    // La tarjeta queda con los contadores del servidor: la línea devuelta ya no figura en preparación
    const alDia = conContadores(comanda(), resultado.contadores);
    assert.deepEqual([alDia[2].pendiente, alDia[2].preparando], [1, 0]);
});

test('dos personas tocan "Todo listo" a la vez: cada unidad se marca una sola vez y nadie ve un error falso', async () => {
    const servidor = servidorFalso(comanda());
    const vistas = lineasParaMover(comanda(), PASOS.listo);
    const [una, otra] = await Promise.all([
        servidor.tocar(vistas, PASOS.listo),
        servidor.tocar([...vistas].reverse(), PASOS.listo)
    ]);
    for (const { id, cantidad, preparando, listo } of servidor.estado.values()) {
        assert.deepEqual([preparando, listo], [0, cantidad]);
        const quienes = [una, otra].filter(({ hechas }) => hechas.some((item) => item.id === id));
        assert.equal(quienes.length, 1, `la línea ${id} la marcó una sola persona`);
    }
    for (const { hechas, adelantadas, fallidas } of [una, otra]) {
        assert.equal(hechas.length + adelantadas.length, 3);
        assert.deepEqual(fallidas, []);
    }
    const tarde = await servidor.tocar(vistas, PASOS.listo);
    assert.equal(texto(tarde), 'Mesa 1. Otra persona ya marcó listo: Tiamat, Tostada, Draco.');
});

test('uno marca un plato suelto mientras otro toca "Todo listo": se marca una vez y sigue con los demás', async () => {
    const servidor = servidorFalso(comanda());
    const vistas = lineasParaMover(comanda(), PASOS.listo);
    const [suelto, todo] = await Promise.all([
        servidor.tocar(vistas.slice(0, 1), PASOS.listo),
        servidor.tocar(vistas, PASOS.listo)
    ]);
    assert.deepEqual(nombres(suelto.hechas), ['Tiamat']);
    assert.deepEqual(nombres(todo.adelantadas), ['Tiamat']);
    assert.equal(servidor.estado.get(1).listo, 2);
    assert.equal(texto(todo), 'Mesa 1. Otra persona ya marcó listo: Tiamat. Lo demás quedó listo.');
});

test('si además el mesero ya entregó lo que marcó la otra persona, tampoco es un error', () => {
    const [vista] = lineasParaMover([linea(1, 'Tiamat', { preparando: 2 })], PASOS.listo);
    const ahora = (contadores) => ({ pendiente: 0, preparando: 0, listo: 0, entregado: 0, ...contadores });
    assert.equal(yaSeMovio(PASOS.listo, vista, ahora({ entregado: 2 })), true);
    assert.equal(yaSeMovio(PASOS.listo, vista, ahora({ listo: 1, entregado: 1 })), true);
    // Solo una parte: la línea sigue pendiente y hay que decirlo
    assert.equal(yaSeMovio(PASOS.listo, vista, ahora({ preparando: 1, listo: 1 })), false);
    // El mesero bajó la cantidad: no la hizo nadie
    const [porHacer] = lineasParaMover([linea(1, 'Tiamat', { pendiente: 2 })], PASOS.empezar);
    assert.equal(yaSeMovio(PASOS.empezar, porHacer, ahora({ pendiente: 1 })), false);
    assert.equal(yaSeMovio(PASOS.empezar, porHacer, ahora({ listo: 2 })), true);
});

test('dos personas empiezan la misma comanda: a la segunda se le dice quién quedó con cada plato', async () => {
    const pendientes = [linea(1, 'Tiamat', { pendiente: 2 }), linea(2, 'Tostada', { pendiente: 1 })];
    const servidor = servidorFalso(pendientes);
    const vistas = lineasParaMover(pendientes, PASOS.empezar);
    await servidor.tocar(vistas.slice(0, 1), PASOS.empezar);
    const segunda = await servidor.tocar(vistas, PASOS.empezar);
    assert.equal(texto(segunda, PASOS.empezar), 'Mesa 1. Otra persona ya empezó: Tiamat. Lo demás pasó a Haciendo.');
    assert.equal(servidor.estado.get(1).preparando, 2);
});

test('"Volver a Haciendo" no recupera lo que el mesero ya se llevó', async () => {
    const listas = [linea(1, 'Tiamat', { listo: 2 }), linea(2, 'Tostada', { listo: 1 })];
    const servidor = servidorFalso(listas);
    Object.assign(servidor.estado.get(1), { listo: 0, entregado: 2 });
    const vistas = lineasParaMover(listas, PASOS.volver);
    const resultado = await servidor.tocar(vistas, PASOS.volver);
    assert.equal(
        texto(resultado, PASOS.volver),
        'Mesa 1. No volvió a Haciendo: Tiamat (ya se entregó). Lo demás volvió a Haciendo.'
    );
    assert.deepEqual([servidor.estado.get(1).entregado, servidor.estado.get(2).preparando], [2, 1]);

    // Dos personas la devuelven: la segunda no ve un error por la que ya volvió
    const otra = await servidor.tocar(vistas.slice(1), PASOS.volver);
    assert.equal(texto(otra, PASOS.volver), 'Mesa 1. Otra persona ya lo devolvió: Tostada.');
    assert.equal(servidor.estado.get(2).preparando, 1);
});

test('"Entregado" saca la comanda de Listos sin tocar lo que falta, y se puede deshacer', async () => {
    const lineas = [linea(1, 'Tiamat', { preparando: 1, listo: 2 }), linea(2, 'Tostada', { listo: 1 })];
    const servidor = servidorFalso(lineas);
    const resultado = await servidor.tocar(lineasParaMover(lineas, PASOS.entregar), PASOS.entregar);
    assert.equal(texto(resultado, PASOS.entregar), '');
    assert.equal(textoHecho('Mesa 1', PASOS.entregar, resultado.hechas), 'Mesa 1: 3 productos entregados');
    const alDia = conContadores(lineas, resultado.contadores);
    assert.deepEqual(comandasDe(alDia, 'listos'), []);
    assert.deepEqual([alDia[0].preparando, alDia[0].entregado], [1, 2]);

    const vuelta = resultado.hechas.map((item) => ({ ...item, antes: resultado.contadores.get(item.id) }));
    const inverso = pasoInverso(PASOS.entregar);
    const deshecho = await servidor.tocar(vuelta, inverso);
    assert.equal(deshecho.hechas.length, 2);
    assert.deepEqual([servidor.estado.get(1).listo, servidor.estado.get(1).entregado], [2, 0]);
    // El mesero ya lo había deshecho: no es un error
    const tarde = await servidor.tocar(vuelta, inverso);
    assert.equal(texto(tarde, inverso), 'Mesa 1. Otra persona ya deshizo: Tiamat, Tostada.');
});

test('cocina y el mesero entregan lo mismo: a cocina se le dice que ya lo entregó otra persona', async () => {
    const listas = [
        linea(1, 'Tiamat', { listo: 2 }),
        linea(2, 'Tostada', { listo: 1 }),
        linea(3, 'Draco', { listo: 2 })
    ];
    const servidor = servidorFalso(listas);
    // El mesero llevó todo el Tiamat y uno de los dos Draco
    Object.assign(servidor.estado.get(1), { listo: 0, entregado: 2 });
    Object.assign(servidor.estado.get(3), { listo: 1, entregado: 1 });
    const resultado = await servidor.tocar(lineasParaMover(listas, PASOS.entregar), PASOS.entregar);
    assert.equal(
        texto(resultado, PASOS.entregar),
        'Mesa 1. No se entregó: Draco (cambió mientras tanto). Otra persona ya entregó: Tiamat. Lo demás quedó entregado.'
    );
    assert.deepEqual(
        [...servidor.estado.values()].map(({ listo, entregado }) => [listo, entregado]),
        [
            [0, 2],
            [0, 1],
            [1, 1]
        ]
    );
});

test('si se corta la señal, para y dice qué quedó sin confirmar', async () => {
    const servidor = servidorFalso(comanda());
    servidor.fallas.set(2, { sinConexion: true });
    const resultado = await servidor.tocar(lineasParaMover(comanda(), PASOS.listo), PASOS.listo);
    assert.deepEqual(servidor.pedidas, [1, 2]);
    assert.ok(resultado.corte.sinConexion);
    assert.equal(
        texto(resultado),
        'Mesa 1. Sin confirmar: Tostada, Draco. Revisa la lista antes de repetir. Lo demás quedó listo.'
    );
});

test('con el día cerrado o la sesión vencida no insiste; con un error del servidor sigue y no afirma que falló', async () => {
    for (const falla of [{ estado: 409, codigo: 'DIA_CERRADO' }, { estado: 401 }]) {
        const servidor = servidorFalso(comanda());
        servidor.fallas.set(1, falla);
        const resultado = await servidor.tocar(lineasParaMover(comanda(), PASOS.listo), PASOS.listo);
        assert.deepEqual(servidor.pedidas, [1]);
        assert.equal(resultado.sinConfirmar.length, 3);
    }
    const servidor = servidorFalso(comanda());
    servidor.fallas.set(1, { estado: 502 });
    const resultado = await servidor.tocar(lineasParaMover(comanda(), PASOS.listo), PASOS.listo);
    assert.equal(resultado.corte, null);
    assert.match(texto(resultado), /Sin confirmar: Tiamat\. .* Lo demás quedó listo\./);
});

test('si se cierra la sesión a mitad, no sigue marcando a nombre de quien salió', async () => {
    const servidor = servidorFalso(comanda());
    await servidor.tocar(lineasParaMover(comanda(), PASOS.listo), PASOS.listo, () => servidor.pedidas.length < 1);
    assert.deepEqual(servidor.pedidas, [1]);
});

// ---- Dibujo (#444) ----

// Sin DOM: alcanza con lo que la pantalla escribe en `raiz` y con poder "tocar" un botón
function dibujarCocina(lineas, pantalla) {
    globalThis.document ??= { activeElement: null };
    let alPulsar;
    const raiz = {
        innerHTML: '',
        contains: () => false,
        querySelectorAll: () => [],
        replaceChildren() {},
        addEventListener: (_tipo, escucha) => (alPulsar = escucha)
    };
    const pestanas = { querySelectorAll: () => [], addEventListener() {} };
    const actual = { zona: 'COCINA', zonas: ['COCINA'], cargada: true };
    const cocina = crearCocina({
        raiz,
        pestanas,
        sesion: () => actual,
        redibujar: () => cocina.dibujar(actual),
        hayVersion: () => false
    });
    cocina.iniciar(actual);
    actual.cocina.lineas = lineas;
    cocina.dibujar(actual);
    const tocar = (accion) => {
        const boton = { dataset: { accion }, getAttribute: () => null };
        alPulsar({ target: { closest: () => boton } });
    };
    if (pantalla) tocar(pantalla);
    return { html: () => raiz.innerHTML.replace(/\s+/g, ' '), tocar };
}

test('en Por hacer la mesa que ya pagó lo dice en su título y el botón nombra la mesa (#444)', () => {
    const vista = dibujarCocina([linea(1, 'Brownie', { pendiente: 1 }, { orden_pagada: true })]);
    assert.match(vista.html(), /<article class="cocinaComanda cocinaPorHacer">/);
    assert.match(vista.html(), /<h3>Mesa 1 · Pagada<\/h3>/);
    assert.match(vista.html(), /aria-label="Empezar: Mesa 1"/);
});

test('en Listos "Volver a Haciendo" va antes que "Entregado" (#444)', () => {
    const html = dibujarCocina([linea(1, 'Papas', { listo: 1 })], 'listos').html();
    const volver = html.indexOf('aria-label="Volver a Haciendo: Mesa 1"');
    const entregar = html.indexOf('aria-label="Entregado: Mesa 1"');
    assert.match(html, />Entregado<\/button>/);
    assert.ok(volver >= 0 && entregar > volver);
});

test('en Totales cada mesa y nota es una línea, y la flecha vuelve a Por hacer (#444)', () => {
    const lineas = [
        linea(1, '', { pendiente: 1 }, { producto: { id: 7, nombre: 'Brownie', zona: 'COCINA' } }),
        linea(
            2,
            '',
            { pendiente: 2 },
            { producto: { id: 7, nombre: 'Brownie', zona: 'COCINA' }, comentario: '<b>Para llevar' }
        )
    ];
    const vista = dibujarCocina(lineas, 'totales');
    assert.match(
        vista.html(),
        /<span><b>1<\/b> para Mesa 1<\/span><span><b>2<\/b> para Mesa 1 · <em>&lt;b&gt;Para llevar<\/em><\/span>/
    );
    assert.match(vista.html(), /class="meseroAtras" data-accion="hacer" aria-label="Volver a Por hacer"/);
    vista.tocar('hacer');
    assert.match(vista.html(), /<h2>Por hacer<\/h2>/);
});

test('el plato es el texto más grande de la comanda y "Empezar" no baja de 100 × 56 px (#444)', () => {
    const hoja = readFileSync(new URL('../pedidos/estilos.css', import.meta.url), 'utf8');
    const regla = (selector) => {
        const desde = hoja.indexOf(`\n${selector} {`);
        assert.ok(desde >= 0, `falta "${selector}"`);
        return hoja.slice(desde, hoja.indexOf('}', desde));
    };
    const rem = (selector) => Number(regla(selector).match(/font-size: ([\d.]+)rem/)[1]);
    assert.equal(rem('.cocinaComanda ul'), 1.1);
    for (const otro of ['.cocinaComanda h3', '.cocinaComanda small', '.cocinaEspera']) {
        assert.ok(rem(otro) < rem('.cocinaComanda ul'), otro);
    }
    const empezar = regla('#cocina .cocinaPorHacer .btn-primary');
    assert.match(empezar, /width: 100px;/);
    assert.match(empezar, /min-height: 56px;/);
});
