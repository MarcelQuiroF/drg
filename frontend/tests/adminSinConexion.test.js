import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    describirOperacion,
    idsPendientes,
    armarResolucion,
    tituloDeOrden,
    opcionesDeDestino,
    armarReintento,
    mensajeDeReintento,
    textoDeReintento,
    textosDeResolucion,
    textoDelResumen,
    quePaso,
    porQue,
    grupoHTML,
    EXPLICACIONES,
    bsDeCentavos
} from '../js/modules/adminSinConexion.js';

const nombres = { productos: { 7: 'Café' }, juegos: { 3: 'Catan' } };

test('los montos de la caja llegan en centavos', () => {
    assert.equal(bsDeCentavos(1050), 'Bs 10.50');
    assert.equal(bsDeCentavos(0), 'Bs 0.00');
});

test('describe lo que registró la caja con los nombres del catálogo', () => {
    const pedir = {
        tipo: 'PEDIR',
        datos: { lineas: [{ producto_id: 7, cantidad: 2, precio: 1000, comentario: 'Sin azúcar' }] }
    };
    assert.equal(describirOperacion(pedir, nombres), 'Pedir: 2 × Café (Bs 10.00) "Sin azúcar"');
    // Un producto que ya no está en los nombres se muestra por su id
    const otro = { tipo: 'PEDIR', datos: { lineas: [{ producto_id: 9, cantidad: 1, precio: 500 }] } };
    assert.equal(describirOperacion(otro, nombres), 'Pedir: 1 × Producto #9 (Bs 5.00)');
    assert.equal(
        describirOperacion({ tipo: 'PRESTAR_JUEGO', datos: { juego_id: 3, precio: 2000 } }, nombres),
        'Prestar: 1 × Catan (Bs 20.00)'
    );
    assert.equal(
        describirOperacion({
            tipo: 'COBRAR',
            datos: {
                pagos: [
                    { tipo: 'EFECTIVO', centavos: 1500 },
                    { tipo: 'QR', centavos: 500 }
                ],
                cierra: true
            }
        }),
        'Cobrar Bs 20.00 (EFECTIVO Bs 15.00 + QR Bs 5.00) y cerrar la orden'
    );
    assert.equal(
        describirOperacion({ tipo: 'DESCONTAR', datos: { monto: 0, porcentaje: 10, motivo: 'Demora', item: null } }),
        'Descuento de 10 % a toda la cuenta: "Demora"'
    );
    assert.equal(
        describirOperacion({
            tipo: 'DESCONTAR',
            datos: { monto: 250, porcentaje: 0, motivo: 'Frío', item: { tipo: 'producto', id: 4 } }
        }),
        'Descuento de Bs 2.50 a la línea de producto #4: "Frío"'
    );
    assert.equal(
        describirOperacion({ tipo: 'QUITAR', datos: { linea: { tipo: 'producto', uuid: 'a' }, cantidad: 1 } }),
        'Quitar 1 unidad de una línea de producto pedida sin internet'
    );
    assert.equal(describirOperacion({ tipo: 'ENTRADA', datos: { personas: 3 } }), 'Entrada: 3 personas');
    assert.equal(
        describirOperacion({ tipo: 'ABRIR_ORDEN', datos: { modo_juegos: 'ENTRADA', precio_entrada: 1000 } }),
        'Abrir la orden (entrada por persona a Bs 10.00)'
    );
});

const grupo = {
    orden: 'c9',
    orden_id: null,
    mesa: { id: 3, nombre: 'Mesa 3', numero: 3 },
    operaciones: [
        { id: 1, estado: 'CONFLICTO', avisos: [], resuelta_en: null },
        { id: 2, estado: 'APLICADA', avisos: [{ codigo: 'HORA_CORREGIDA' }], resuelta_en: null },
        { id: 3, estado: 'APLICADA', avisos: [], resuelta_en: null },
        { id: 4, estado: 'DESCARTADA', avisos: [], resuelta_en: '2026-12-17T20:00:00Z' }
    ]
};

test('se resuelven juntas las pendientes de la orden: conflictos y avisos sin revisar', () => {
    assert.deepEqual(idsPendientes(grupo), [1, 2]);
    assert.deepEqual(armarResolucion(grupo, '  Se cobró a mano.  '), { operaciones: [1, 2], nota: 'Se cobró a mano.' });
    assert.throws(() => armarResolucion(grupo, '   '), /nota/);
});

test('el título dice qué orden y qué mesa', () => {
    assert.equal(tituloDeOrden(grupo), 'Orden abierta sin internet · Mesa 3');
    assert.equal(tituloDeOrden({ ...grupo, orden_id: 120, mesa: null }), 'Orden #120 · mesa sin dato');
    assert.equal(
        tituloDeOrden({ ...grupo, orden: '999', orden_id: null, mesa: null }),
        'Orden #999 (no está en el servidor) · mesa sin dato'
    );
});

test('#302: primero la orden abierta de esa mesa, después las mesas libres y las otras órdenes', () => {
    const destinos = {
        ordenes: [
            { id: 118, total: 15, mesa: { id: 1, nombre: 'Mesa 1', numero: 1 } },
            { id: 120, total: 20.5, mesa: { id: 3, nombre: 'Mesa 3', numero: 3 } }
        ],
        mesas: [{ id: 8, nombre: 'Mesa 8', numero: 8, piso: 'Planta baja' }]
    };
    assert.deepEqual(
        opcionesDeDestino(grupo, destinos).map((g) => g.opciones),
        [
            [{ valor: 'orden:120', texto: 'Orden #120 · Mesa 3 · Bs 20.50' }],
            [{ valor: 'mesa:8', texto: 'Mesa 8 · Planta baja' }],
            [{ valor: 'orden:118', texto: 'Orden #118 · Mesa 1 · Bs 15.00' }]
        ]
    );
    assert.deepEqual(opcionesDeDestino(grupo, null), []);
});

test('#302: el reintento lleva la orden como la nombró la caja y, si se eligió, el destino', () => {
    assert.deepEqual(armarReintento(grupo), { orden: 'c9' });
    assert.deepEqual(armarReintento(grupo, 'mesa:8'), { orden: 'c9', destino: { mesa_id: 8 } });
    assert.deepEqual(armarReintento(grupo, 'orden:120'), { orden: 'c9', destino: { orden_id: 120 } });
    // Apretó "Aplicar ahí" sin elegir: no se reintenta donde decía la caja sin querer
    assert.throws(() => armarReintento(grupo, ''), /Elige/);
});

test('#302: dice si se guardó o no, y si queda algo por revisar', () => {
    const aplicada = { estado: 'APLICADA', orden_id: 120, operaciones: 3, avisos: 0 };
    assert.equal(mensajeDeReintento(aplicada), 'Listo: quedó en la orden #120.');
    assert.equal(
        mensajeDeReintento({ ...aplicada, avisos: 1 }),
        'Listo: quedó en la orden #120. Todavía hay algo por revisar.'
    );
    assert.equal(
        mensajeDeReintento({ estado: 'CONFLICTO', motivo: 'DIA_CERRADO', mensaje: 'El día se cerró.' }),
        'No se guardó nada: el día se cerró. Arregla eso y vuelve a intentar.'
    );
});

test('#302: queda a la vista quién reintentó, qué eligió y cuándo', () => {
    const op = {
        estado: 'APLICADA',
        reintentada_en: '2026-12-23T18:30:00Z',
        reintentada_por: { id: 1, nombre: 'Ana' },
        destino: { orden_id: 120, mesa: { id: 3, nombre: 'Mesa 3', numero: 3 } }
    };
    assert.equal(
        textoDeReintento(op),
        'Ana la aplicó al reintentar en la orden #120 (Mesa 3) el 23/12/2026 a las 14:30'
    );
    const enMesa = {
        ...op,
        estado: 'CONFLICTO',
        destino: { orden_id: null, mesa: { id: 8, nombre: 'Mesa 8', numero: 8 } }
    };
    assert.equal(textoDeReintento(enMesa), 'Ana lo intentó en la Mesa 8 el 23/12/2026 a las 14:30');
    assert.match(textoDeReintento({ ...op, destino: null }), /^Ana la aplicó al reintentar el /);
    assert.equal(textoDeReintento({ ...op, reintentada_en: null }), '');
});

test('#452: quién resolvió o revisó, una línea por vez y con la nota como se escribió', () => {
    const base = { resuelta_en: '2026-12-23T18:30:00Z', resuelta_por: { nombre: 'Ana' }, nota_resolucion: 'Se cobró' };
    assert.deepEqual(
        textosDeResolucion([
            { ...base, estado: 'APLICADA' },
            { ...base, estado: 'DESCARTADA' }
        ]),
        ['Ana la resolvió el 23/12/2026 a las 14:30: Se cobró']
    );
    assert.match(textosDeResolucion([{ ...base, estado: 'APLICADA' }])[0], /^Ana la revisó /);
});

test('#452: manda el mensaje del servidor, que puede traer un monto o una cantidad', () => {
    assert.equal(
        porQue('ITEM_EN_PREPARACION', 'Cocina ya empezó 2: no se pueden quitar.'),
        'Cocina ya empezó 2: no se pueden quitar.'
    );
    assert.equal(porQue('DIA_CERRADO', null), EXPLICACIONES.DIA_CERRADO);
    // Un motivo que la pantalla no conoce muestra el mensaje
    assert.equal(porQue('ALGO_NUEVO', 'Falta el dato X.'), 'Falta el dato X.');
    assert.equal(porQue('ALGO_NUEVO', null), 'No se pudo guardar.');
});

test('#452: «Qué pasó» no muestra códigos en mayúsculas', () => {
    const otra = {
        estado: 'CONFLICTO',
        motivo: 'ORDEN_EN_CONFLICTO',
        mensaje: 'No se aplicó: la operación 1 de esta orden quedó en conflicto (MESA_OCUPADA).'
    };
    assert.deepEqual(quePaso(otra), [EXPLICACIONES.ORDEN_EN_CONFLICTO]);
    assert.deepEqual(quePaso({ estado: 'DESCARTADA', motivo: 'ORDEN_EN_CONFLICTO' }), [
        EXPLICACIONES.ORDEN_EN_CONFLICTO
    ]);
    assert.deepEqual(quePaso({ estado: 'APLICADA', avisos: [{ codigo: 'AVISO_NUEVO' }] }), [
        'Hay algo para revisar en esta operación.'
    ]);
    assert.deepEqual(quePaso({ estado: 'APLICADA', avisos: [] }), ['Se guardó.']);
});

test('#452: el resumen cuenta órdenes y cuántas no dejan cerrar el día', () => {
    const orden = (bloquea) => ({ bloquea_cierre: bloquea });
    assert.deepEqual(textoDelResumen({ estado: 'pendientes', ordenes: [orden(true)] }), {
        cuantas: '1 orden por revisar',
        resto: ' · no deja cerrar el día'
    });
    assert.deepEqual(textoDelResumen({ ordenes: [orden(true), orden(true), orden(false)] }), {
        cuantas: '3 órdenes por revisar',
        resto: ' · 2 no dejan cerrar el día'
    });
    assert.match(textoDelResumen({ ordenes: [orden(false)], hay_mas: true }).resto, /^\. Se ven las primeras\./);
    assert.equal(textoDelResumen({ ordenes: [] }), null);
    assert.equal(textoDelResumen({ estado: 'resueltas', ordenes: [orden(false)] }), null);
});

test('#452: la tarjeta ofrece las dos salidas, apagadas hasta tener el dato, y sin códigos', () => {
    const op = {
        id: 1,
        tipo: 'ABRIR_ORDEN',
        datos: {},
        estado: 'CONFLICTO',
        motivo: 'MESA_OCUPADA',
        mensaje: 'La mesa se ocupó en el servidor durante el corte.',
        avisos: [],
        ocurrio_en: '2026-12-30T22:20:00Z',
        lote: { dispositivo: 'caja', jornada: { fecha: '2026-12-30' }, sesion: { nombre: '<b>Cajero' } }
    };
    const tarjeta = { ...grupo, operaciones: [op], conflictos: 1, bloquea_cierre: true, puede_elegir_destino: true };
    const html = grupoHTML(tarjeta, { nombres, destinos: null }, 0);
    assert.match(html, /30\/12 18:20/);
    assert.match(html, /data-label="Qué pasó">La mesa se ocupó/);
    assert.match(html, /value="destino" disabled>Aplicar ahí/);
    assert.match(html, /disabled>Resolver sin aplicar/);
    assert.match(html, /&lt;b&gt;Cajero/);
    assert.doesNotMatch(html, /MESA_OCUPADA/);
    // Solo con avisos: ya se guardó, no hay nada que reintentar
    const avisada = { ...op, estado: 'APLICADA', motivo: null, avisos: [{ codigo: 'HORA_CORREGIDA' }] };
    const solo = grupoHTML({ ...tarjeta, operaciones: [avisada], conflictos: 0 }, { nombres }, 0);
    assert.match(solo, /Ya se guardó\. Revisa lo que cambió\./);
    assert.doesNotMatch(solo, /Reintentar|HORA_CORREGIDA/);
});
