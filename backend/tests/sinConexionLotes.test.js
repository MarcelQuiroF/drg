'use strict';

// POST /sin-conexion/lotes (#288, ADR-016): la caja sube la cola de lo que hizo sin internet.
const { randomUUID } = require('crypto');
const jwt = require('jsonwebtoken');
const { DatabaseError } = require('sequelize');
const { anonimo, comoRol, comoRolEnPedidos, iniciarSesion } = require('./soporte/api');
const { mesaLibre, juegoConPrecio } = require('./soporte/datos');
const { repetirCarrera } = require('./soporte/carreras');
const {
    Producto,
    Jornada,
    Mesa,
    Orden,
    Pedido,
    Cobro,
    Descuento,
    ContenedorProducto,
    ContenedorJuego,
    Empleado,
    LoteSinConexion,
    OperacionSinConexion
} = require('../src/models');

const RUTA = '/sin-conexion/lotes';
const MINUTO = 60 * 1000;

let caja; // quien sube: el cajero, con su sesión de ahora
let tokenMesero; // la sesión que estaba abierta en la caja durante el corte
let mesero;
let jornada;
let cafe; // 10 Bs
let torta; // 15 Bs

// Hace `minutos` (la jornada del seed se abre al empezar el archivo: se mueve 3 h atrás)
const hace = (minutos) => new Date(Date.now() - minutos * MINUTO).toISOString();

beforeAll(async () => {
    caja = await comoRol('CAJERO');
    tokenMesero = await iniciarSesion('MESERO');
    mesero = await Empleado.findOne({ where: { rol: 'MESERO' } });
    jornada = await Jornada.findOne({ where: { cerrada_en: null } });
    await jornada.update({ abierta_en: new Date(Date.now() - 180 * MINUTO) });
    cafe = await Producto.create({ nombre: 'Café lote', precio: 10, zona: 'CAFETERIA' });
    torta = await Producto.create({ nombre: 'Torta lote', precio: 15, zona: 'COCINA' });
});

// Un lote con las operaciones dadas. La foto es "de hace 2 h" salvo que se diga otra cosa.
function lote(operaciones, extra = {}) {
    return {
        clave: randomUUID(),
        jornada_id: jornada.id,
        foto_en: hace(120),
        sesion: tokenMesero,
        dispositivo: 'Caja de prueba',
        operaciones,
        ...extra
    };
}

const op = (tipo, orden, datos = {}, ocurrio_en = hace(60)) => ({
    clave: randomUUID(),
    tipo,
    orden,
    ocurrio_en,
    datos
});

const subir = (cuerpo) => caja.post(RUTA).send(cuerpo);

// Una orden abierta en línea, con lo que se pida: { productos: [[producto, cantidad]] }
async function ordenEnLinea(mesa, { productos = [] } = {}) {
    const {
        body: { orden }
    } = await caja.post('/ordenes').send({ mesa_id: mesa.id }).expect(201);
    for (const [producto, cantidad] of productos) {
        await caja
            .post('/ordenes-productos')
            .send({ orden_id: orden.id, producto_id: producto.id, cantidad })
            .expect(201);
    }
    return orden;
}

describe('quién puede subir', () => {
    test('sin sesión 401; cocina, cafetería y la PWA 403', async () => {
        await anonimo.post(RUTA).send(lote([])).expect(401);
        for (const rol of ['COCINA', 'CAFETERIA']) await (await comoRol(rol)).post(RUTA).send(lote([])).expect(403);
        await (await comoRolEnPedidos('MESERO')).post(RUTA).send(lote([])).expect(403);
    });

    test('un lote mal formado es 400 y no aplica nada', async () => {
        const orden = randomUUID();
        const mesa = await mesaLibre();
        const res = await subir(
            lote([
                op('ABRIR_ORDEN', orden, { mesa_id: mesa.id, modo_juegos: 'TAMANO' }),
                op('PEDIR', orden, {
                    pedido: randomUUID(),
                    lineas: [{ uuid: randomUUID(), producto_id: cafe.id, cantidad: 0, precio: 10 }]
                })
            ])
        ).expect(400);
        expect(res.body).toMatchObject({ codigo: 'LOTE_INVALIDO', operacion: 1 });
        const caro = op('PRESTAR_JUEGO', orden, { linea: randomUUID(), juego_id: 1, precio: 100_000_000 });
        expect((await subir(lote([caro])).expect(400)).body.codigo).toBe('LOTE_INVALIDO');
        expect(await Orden.count({ where: { clave: orden } })).toBe(0);
        expect(await LoteSinConexion.count()).toBe(0);
    });

    test('la sesión de la caja tiene que estar firmada por el servidor; vencida sirve igual', async () => {
        const otra = jwt.sign({ id: mesero.id, rol: 'MESERO' }, 'otro-secreto');
        const mesa = await mesaLibre();
        const abrir = () => op('ABRIR_ORDEN', randomUUID(), { mesa_id: mesa.id, modo_juegos: 'TAMANO' });
        const malo = await subir(lote([abrir()], { sesion: otra })).expect(400);
        expect(malo.body.codigo).toBe('SESION_INVALIDA');

        const pwa = await iniciarSesion('MESERO', 'pedidos');
        expect((await subir(lote([abrir()], { sesion: pwa })).expect(400)).body.codigo).toBe('SESION_INVALIDA');

        const vencida = jwt.sign({ id: mesero.id, rol: 'MESERO' }, process.env.JWT_SECRET, { expiresIn: -60 });
        const { body } = await subir(lote([abrir()], { sesion: vencida })).expect(200);
        expect(body.resumen).toEqual({ aplicadas: 1, conflictos: 0, descartadas: 0 });
        const guardado = await LoteSinConexion.findByPk(body.lote.id);
        expect(guardado.sesion_empleado_id).toBe(mesero.id);
        expect(guardado.subido_por).not.toBe(mesero.id);
    });
});

describe('una orden hecha entera sin internet', () => {
    test('abierta, pedida, con juego, descuento y cobrada: queda cobrada con la hora y los precios de la caja', async () => {
        const mesa = await mesaLibre();
        const juego = await juegoConPrecio('Juego lote', 20);
        const orden = randomUUID();
        const [lineaCafe, lineaTorta, prestamo, descuento, cobro] = [1, 2, 3, 4, 5].map(() => randomUUID());
        // El café se vendió a 8 (precio de la foto) aunque el catálogo diga 10
        const operaciones = [
            op('ABRIR_ORDEN', orden, { mesa_id: mesa.id, modo_juegos: 'TAMANO' }, hace(90)),
            op(
                'PEDIR',
                orden,
                {
                    pedido: randomUUID(),
                    lineas: [
                        { uuid: lineaCafe, producto_id: cafe.id, cantidad: 2, precio: 8, comentario: 'Sin azúcar' },
                        { uuid: lineaTorta, producto_id: torta.id, cantidad: 1, precio: '15.00' }
                    ]
                },
                hace(89)
            ),
            op('PRESTAR_JUEGO', orden, { linea: prestamo, juego_id: juego.id, precio: 20 }, hace(88)),
            op(
                'IMPRIMIR',
                orden,
                { zona: 'CAFETERIA', lineas: [{ linea: { tipo: 'producto', uuid: lineaCafe }, cantidad: 2 }] },
                hace(88)
            ),
            op(
                'DESCONTAR',
                orden,
                { descuento, item: { tipo: 'producto', uuid: lineaTorta }, monto: 5, motivo: 'Torta tardó' },
                hace(70)
            ),
            // 16 + 10 + 20 = 46
            op(
                'COBRAR',
                orden,
                {
                    cobro,
                    pagos: [
                        { tipo: 'EFECTIVO', monto: 30 },
                        { tipo: 'QR', monto: 16 }
                    ],
                    cierra: true
                },
                hace(60)
            )
        ];
        const { body } = await subir(lote(operaciones)).expect(200);

        expect(body.resumen).toEqual({ aplicadas: 6, conflictos: 0, descartadas: 0 });
        expect(body.lote.repetido).toBe(false);
        expect(body.operaciones.map((o) => o.estado)).toEqual(Array(6).fill('APLICADA'));
        expect(body.operaciones[1].avisos).toEqual([
            { codigo: 'PRECIO_DISTINTO', producto_id: cafe.id, foto: 8, catalogo: 10 }
        ]);

        const creada = await Orden.findOne({ where: { clave: orden } });
        expect(body.operaciones[0].ids).toEqual({ [orden]: creada.id });
        expect(creada).toMatchObject({ finalizado: true, total: '46.00', mesa_id: mesa.id });
        expect(creada.createdAt.toISOString()).toBe(operaciones[0].ocurrio_en);
        // #46: a nombre de la sesión de la caja, como el pedido y el cobro de abajo, no de quien sube (⚠ P-51)
        expect(creada.abierta_por).toBe(mesero.id);
        expect(creada.cobrada_en.toISOString()).toBe(operaciones[5].ocurrio_en);
        // Nunca ocupó la mesa (decisión 9)
        expect((await Mesa.findByPk(mesa.id)).estado).toBe(0);

        const lineas = await ContenedorProducto.findAll({ where: { orden_id: creada.id }, order: [['id', 'ASC']] });
        expect(lineas.map((l) => [l.precio_unitario, l.cantidad, l.cantidad_recibido, l.cantidad_enviado])).toEqual([
            ['8.00', 2, 0, 2],
            ['15.00', 1, 0, 1]
        ]);
        expect(body.operaciones[1].ids).toEqual({ [lineaCafe]: lineas[0].id, [lineaTorta]: lineas[1].id });
        expect(lineas[0].createdAt.toISOString()).toBe(operaciones[1].ocurrio_en);
        const pedido = await Pedido.findByPk(lineas[0].pedido_id);
        expect(pedido.empleado_id).toBe(mesero.id);

        const juegoPrestado = await ContenedorJuego.findOne({ where: { clave: prestamo } });
        expect(juegoPrestado).toMatchObject({ orden_id: creada.id, precio_unitario: '20.00' });
        const descontado = await Descuento.findOne({ where: { clave: descuento } });
        expect(descontado).toMatchObject({ contenedor_producto_id: lineas[1].id, empleado_id: mesero.id });

        const cobrado = await Cobro.findOne({ where: { clave: cobro } });
        expect(cobrado.registrado_por).toBe(mesero.id);
        expect(cobrado.fecha.toISOString()).toBe(operaciones[5].ocurrio_en);

        // El cierre del día lo cuenta: la cuenta muestra lo pagado
        const { body: cuenta } = await caja.get(`/ordenes/${creada.id}/cuenta`).expect(200);
        expect(cuenta).toMatchObject({ estado: 'COBRADA', total: 46, pagado: 46 });

        const imprimir = op('IMPRIMIR', creada.id, {
            zona: 'COCINA',
            lineas: [{ linea: { tipo: 'producto', uuid: lineaTorta }, cantidad: 1 }]
        });
        await subir(lote([imprimir])).expect(200);
        const historial = await caja.get('/ordenes/' + creada.id + '/impresiones').expect(200);
        expect(historial.body.impresiones).toMatchObject([{ clave: imprimir.clave }, { clave: operaciones[3].clave }]);
    });

    test('abierta, con entrada por persona y cerrada sin pago con un descuento del 100 %', async () => {
        const mesa = await mesaLibre();
        const orden = randomUUID();
        const { body } = await subir(
            lote([
                op('ABRIR_ORDEN', orden, { mesa_id: mesa.id, modo_juegos: 'ENTRADA', precio_entrada: 10 }),
                op('ENTRADA', orden, { personas: 3 }),
                op('DESCONTAR', orden, {
                    descuento: randomUUID(),
                    item: { tipo: 'entrada' },
                    porcentaje: 100,
                    motivo: 'Cumpleaños'
                }),
                op('CERRAR_SIN_PAGO', orden)
            ])
        ).expect(200);
        expect(body.resumen.aplicadas).toBe(4);
        const creada = await Orden.findOne({ where: { clave: orden } });
        expect(creada).toMatchObject({ finalizado: true, total: '0.00', precio_entrada: '10.00' });
        const entrada = await ContenedorJuego.findOne({ where: { orden_id: creada.id } });
        expect(entrada).toMatchObject({ tipo: 'ENTRADA', cantidad: 3 });
    });

    test('abierta y liberada sin pedir nada: la orden se borra y la mesa no cambia', async () => {
        const mesa = await mesaLibre();
        const orden = randomUUID();
        const { body } = await subir(
            lote([op('ABRIR_ORDEN', orden, { mesa_id: mesa.id, modo_juegos: 'TAMANO' }), op('LIBERAR_MESA', orden)])
        ).expect(200);
        expect(body.resumen.aplicadas).toBe(2);
        expect(await Orden.count({ where: { clave: orden } })).toBe(0);
        expect(await Orden.count({ where: { clave: orden }, paranoid: false })).toBe(1);
        expect((await Mesa.findByPk(mesa.id)).estado).toBe(0);
    });

    test('una orden que quedó abierta ocupa su mesa, y se sigue en el lote siguiente', async () => {
        const mesa = await mesaLibre();
        const orden = randomUUID();
        const linea = randomUUID();
        await subir(
            lote([
                op('ABRIR_ORDEN', orden, { mesa_id: mesa.id, modo_juegos: 'TAMANO' }, hace(50)),
                op(
                    'PEDIR',
                    orden,
                    { pedido: randomUUID(), lineas: [{ uuid: linea, producto_id: cafe.id, cantidad: 3, precio: 10 }] },
                    hace(50)
                )
            ])
        ).expect(200);
        const creada = await Orden.findOne({ where: { clave: orden } });
        expect(creada.finalizado).toBe(false);
        expect((await Mesa.findByPk(mesa.id)).estado).toBe(1);

        // Otra vez sin internet: quita un café (entró entregado) y cobra el resto
        const { body } = await subir(
            lote([
                op('QUITAR', orden, { linea: { tipo: 'producto', uuid: linea }, cantidad: 1 }, hace(40)),
                op(
                    'COBRAR',
                    orden,
                    { cobro: randomUUID(), pagos: [{ tipo: 'EFECTIVO', monto: 20 }], cierra: true },
                    hace(30)
                )
            ])
        ).expect(200);
        expect(body.resumen).toMatchObject({ aplicadas: 2, conflictos: 0 });
        expect(body.operaciones[0].avisos).toEqual([]);
        await creada.reload();
        expect(creada).toMatchObject({ finalizado: true, total: '20.00' });
        const cafes = await ContenedorProducto.findOne({ where: { orden_id: creada.id } });
        expect(cafes).toMatchObject({ cantidad: 2, cantidad_enviado: 2 });
        expect((await Mesa.findByPk(mesa.id)).estado).toBe(0);
    });
});

test('un dato que la base rechaza queda como conflicto, no como un 500 que traba la cola', async () => {
    const mesa = await mesaLibre();
    const juego = await juegoConPrecio('Juego rechazado', 10);
    const orden = randomUUID();
    const rechazo = new DatabaseError(Object.assign(new Error('violación de CHECK'), { code: '23514' }));
    const crear = jest.spyOn(ContenedorJuego, 'create').mockRejectedValueOnce(rechazo);
    try {
        const { body } = await subir(
            lote([
                op('ABRIR_ORDEN', orden, { mesa_id: mesa.id, modo_juegos: 'TAMANO' }),
                op('PRESTAR_JUEGO', orden, { linea: randomUUID(), juego_id: juego.id, precio: 10 })
            ])
        ).expect(200);
        expect(body.operaciones.map((o) => o.motivo)).toEqual(['ORDEN_EN_CONFLICTO', 'DATOS_RECHAZADOS']);
    } finally {
        crear.mockRestore();
    }
    expect(await Orden.count({ where: { clave: orden }, paranoid: false })).toBe(0);
});

describe('idempotencia', () => {
    test('el mismo lote otra vez no duplica nada y responde repetido', async () => {
        const mesa = await mesaLibre();
        const orden = randomUUID();
        const cuerpo = lote([
            op('ABRIR_ORDEN', orden, { mesa_id: mesa.id, modo_juegos: 'TAMANO' }),
            op('PEDIR', orden, {
                pedido: randomUUID(),
                lineas: [{ uuid: randomUUID(), producto_id: cafe.id, cantidad: 1, precio: 10 }]
            }),
            op('COBRAR', orden, { cobro: randomUUID(), pagos: [{ tipo: 'EFECTIVO', monto: 10 }] })
        ]);
        const primera = await subir(cuerpo).expect(200);
        const segunda = await subir(cuerpo).expect(200);
        expect(segunda.body.lote).toEqual({ ...primera.body.lote, repetido: true });
        expect(segunda.body.operaciones.map((o) => o.repetida)).toEqual([true, true, true]);
        expect(segunda.body.operaciones.map((o) => o.ids)).toEqual(primera.body.operaciones.map((o) => o.ids));
        const creada = await Orden.findOne({ where: { clave: orden } });
        expect(await ContenedorProducto.count({ where: { orden_id: creada.id } })).toBe(1);
        expect(await Cobro.count({ where: { orden_id: creada.id } })).toBe(1);

        // Reintento partido de otra forma (lote nuevo con las mismas operaciones y una más): solo aplica la nueva
        const otra = await subir(
            lote([...cuerpo.operaciones, op('IMPRIMIR', orden, { zona: 'COCINA', lineas: [] })])
        ).expect(200);
        expect(otra.body.operaciones.map((o) => o.repetida)).toEqual([true, true, true, false]);
        // Imprimir no cambia la orden: se guarda aunque ya esté cobrada
        expect(otra.body.operaciones[3]).toMatchObject({ estado: 'APLICADA', repetida: false });
    });

    test('la misma clave con otro contenido es 409 CLAVE_USADA y no aplica nada', async () => {
        const mesa = await mesaLibre();
        const orden = randomUUID();
        const cuerpo = lote([op('ABRIR_ORDEN', orden, { mesa_id: mesa.id, modo_juegos: 'TAMANO' })]);
        await subir(cuerpo).expect(200);

        const otroLote = { ...cuerpo, dispositivo: 'Otra caja' };
        expect((await subir(otroLote).expect(409)).body.codigo).toBe('CLAVE_USADA');

        const otraMesa = await mesaLibre();
        const nueva = randomUUID();
        const cambiada = lote([
            op('ABRIR_ORDEN', nueva, { mesa_id: otraMesa.id, modo_juegos: 'TAMANO' }),
            { ...cuerpo.operaciones[0], datos: { mesa_id: otraMesa.id, modo_juegos: 'TAMANO' } }
        ]);
        const res = await subir(cambiada).expect(409);
        expect(res.body).toMatchObject({ codigo: 'CLAVE_USADA', operacion: 1 });
        expect(await Orden.count({ where: { clave: nueva } })).toBe(0);
        expect(await LoteSinConexion.count({ where: { clave: cambiada.clave } })).toBe(0);
    });

    test('dos subidas a la vez del mismo lote aplican una sola vez', async () => {
        const mesas = [await mesaLibre(), await mesaLibre(), await mesaLibre()];
        const ordenes = mesas.map(() => randomUUID());
        const estados = await repetirCarrera(3, (ronda) => {
            const orden = ordenes[ronda - 1];
            const cuerpo = lote([
                op('ABRIR_ORDEN', orden, { mesa_id: mesas[ronda - 1].id, modo_juegos: 'TAMANO' }),
                op('PEDIR', orden, {
                    pedido: randomUUID(),
                    lineas: [{ uuid: randomUUID(), producto_id: cafe.id, cantidad: 2, precio: 10 }]
                }),
                op('COBRAR', orden, { cobro: randomUUID(), pagos: [{ tipo: 'EFECTIVO', monto: 20 }] })
            ]);
            return [subir(cuerpo), subir(cuerpo)];
        });
        expect(estados).toEqual([
            [200, 200],
            [200, 200],
            [200, 200]
        ]);
        for (const orden of ordenes) {
            const creadas = await Orden.findAll({ where: { clave: orden } });
            expect(creadas).toHaveLength(1);
            expect(await ContenedorProducto.count({ where: { orden_id: creadas[0].id } })).toBe(1);
            expect(await Cobro.count({ where: { orden_id: creadas[0].id } })).toBe(1);
            expect(creadas[0]).toMatchObject({ total: '20.00', finalizado: true });
        }
    });
});

describe('tamaño del lote (#576)', () => {
    const KB = 1024;
    const pesoDe = (cuerpo) => Buffer.byteLength(JSON.stringify(cuerpo));
    // Un pedido de tres cafés, cada uno con un comentario largo y distinto
    const pedirConNotas = (orden, i) =>
        op('PEDIR', orden, {
            pedido: randomUUID(),
            lineas: [1, 2, 3].map((n) => ({
                uuid: randomUUID(),
                producto_id: cafe.id,
                cantidad: 1,
                precio: 10,
                comentario: `Pedido ${i}, café ${n}: ${'sin azúcar '.repeat(20)}`.trim()
            }))
        });

    test('100 operaciones con comentarios largos se aplican y la orden queda cobrada', async () => {
        const mesa = await mesaLibre();
        const orden = randomUUID();
        const cuerpo = lote([
            op('ABRIR_ORDEN', orden, { mesa_id: mesa.id, modo_juegos: 'TAMANO' }),
            ...Array.from({ length: 98 }, (_, i) => pedirConNotas(orden, i)),
            op('COBRAR', orden, { cobro: randomUUID(), pagos: [{ tipo: 'EFECTIVO', monto: 2940 }], cierra: true })
        ]);
        expect(pesoDe(cuerpo)).toBeGreaterThan(100 * KB);

        const { body } = await subir(cuerpo).expect(200);
        expect(body.resumen).toEqual({ aplicadas: 100, conflictos: 0, descartadas: 0 });
        const guardada = await Orden.findOne({ where: { clave: orden } });
        expect(guardada).toMatchObject({ finalizado: true });
        expect(Number(guardada.total)).toBe(2940);
        expect(await ContenedorProducto.count({ where: { orden_id: guardada.id } })).toBe(294);
    });

    test('más de 1 MB es 413 y no aplica nada', async () => {
        const antes = await LoteSinConexion.count();
        await subir(lote([], { relleno: 'x'.repeat(KB * KB) })).expect(413);
        expect(await LoteSinConexion.count()).toBe(antes);
    });

    test('la sesión y el permiso se miran antes de leer el cuerpo', async () => {
        const grande = lote([], { relleno: 'x'.repeat(KB * KB) });
        await anonimo.post(RUTA).send(grande).expect(401);
        await (await comoRol('COCINA')).post(RUTA).send(grande).expect(403);
    });

    test('las demás rutas siguen con el límite de 100 KB, también las de la revisión', async () => {
        const admin = await comoRol('ADMIN');
        const grande = { nota: 'x'.repeat(101 * KB) };
        for (const ruta of ['/sin-conexion/revision/resolver', '/sin-conexion/revision/reintentar', '/ordenes']) {
            await admin.post(ruta).send(grande).expect(413);
        }
    });
});

describe('conflictos: hechos, no órdenes', () => {
    test('mesa ocupada en línea: la orden queda en conflicto entera y las demás órdenes del lote se aplican', async () => {
        const ocupada = await mesaLibre();
        await ordenEnLinea(ocupada);
        const libre = await mesaLibre();
        const enConflicto = randomUUID();
        const buena = randomUUID();
        const { body } = await subir(
            lote([
                op('ABRIR_ORDEN', enConflicto, { mesa_id: ocupada.id, modo_juegos: 'TAMANO' }),
                op('ABRIR_ORDEN', buena, { mesa_id: libre.id, modo_juegos: 'TAMANO' }),
                op('PEDIR', enConflicto, {
                    pedido: randomUUID(),
                    lineas: [{ uuid: randomUUID(), producto_id: cafe.id, cantidad: 1, precio: 10 }]
                })
            ])
        ).expect(200);
        expect(body.operaciones.map((o) => [o.estado, o.motivo])).toEqual([
            ['CONFLICTO', 'MESA_OCUPADA'],
            ['APLICADA', null],
            ['CONFLICTO', 'ORDEN_EN_CONFLICTO']
        ]);
        expect(body.resumen).toEqual({ aplicadas: 1, conflictos: 2, descartadas: 0 });
        // Todo o nada: ni la orden ni su pedido quedaron
        expect(await Orden.count({ where: { clave: enConflicto }, paranoid: false })).toBe(0);
        expect(await Orden.count({ where: { clave: buena } })).toBe(1);
        // Lo hecho no se pierde: queda guardado tal como llegó
        const guardada = await OperacionSinConexion.findOne({ where: { clave: body.operaciones[2].clave } });
        expect(guardada.datos.lineas[0].producto_id).toBe(cafe.id);

        // Lo que llegue después de esa orden también espera la revisión
        const despues = await subir(
            lote([op('COBRAR', enConflicto, { cobro: randomUUID(), pagos: [{ tipo: 'EFECTIVO', monto: 10 }] })])
        ).expect(200);
        expect(despues.body.operaciones[0]).toMatchObject({ estado: 'CONFLICTO', motivo: 'ORDEN_EN_CONFLICTO' });
    });

    test('abierta y cobrada entera en una mesa que se ocupó en línea: se aplica y la mesa sigue con la otra orden', async () => {
        const mesa = await mesaLibre();
        const enLinea = await ordenEnLinea(mesa);
        const orden = randomUUID();
        const { body } = await subir(
            lote([
                op('ABRIR_ORDEN', orden, { mesa_id: mesa.id, modo_juegos: 'TAMANO' }),
                op('PEDIR', orden, {
                    pedido: randomUUID(),
                    lineas: [{ uuid: randomUUID(), producto_id: cafe.id, cantidad: 1, precio: 10 }]
                }),
                op('COBRAR', orden, { cobro: randomUUID(), pagos: [{ tipo: 'QR', monto: 10 }] })
            ])
        ).expect(200);
        expect(body.resumen.aplicadas).toBe(3);
        expect((await Orden.findOne({ where: { clave: orden } })).finalizado).toBe(true);
        expect((await Mesa.findByPk(mesa.id)).estado).toBe(1);
        expect((await Orden.findByPk(enLinea.id)).finalizado).toBe(false);
    });

    test('pagar más de lo que falta (alguien quitó algo en línea): PAGO_SUPERA y no queda nada de esa orden', async () => {
        const mesa = await mesaLibre();
        const orden = await ordenEnLinea(mesa, { productos: [[cafe, 2]] });
        const linea = await ContenedorProducto.findOne({ where: { orden_id: orden.id } });
        // Durante el corte, desde otro dispositivo, quedó un solo café
        await caja.put(`/ordenes-productos/${linea.id}`).send({ cantidad: 1 }).expect(200);
        const descuento = randomUUID();
        const { body } = await subir(
            lote([
                op('DESCONTAR', orden.id, { descuento, monto: 2, motivo: 'Demora' }),
                op('COBRAR', orden.id, { cobro: randomUUID(), pagos: [{ tipo: 'EFECTIVO', monto: 18 }], cierra: true })
            ])
        ).expect(200);
        expect(body.operaciones.map((o) => o.motivo)).toEqual(['ORDEN_EN_CONFLICTO', 'PAGO_SUPERA']);
        expect(body.operaciones[0].avisos).toEqual([]);
        expect(await Descuento.count({ where: { clave: descuento } })).toBe(0);
        expect((await Orden.findByPk(orden.id)).finalizado).toBe(false);
        const guardada = await OperacionSinConexion.findOne({ where: { clave: body.operaciones[1].clave } });
        expect(guardada).toMatchObject({ orden_id: orden.id, estado: 'CONFLICTO' });
        expect(guardada.resultado.datos).toMatchObject({ a_cobrar: 8 });
    });

    test('quitar lo que cocina ya empezó: ITEM_EN_PREPARACION', async () => {
        const orden = await ordenEnLinea(await mesaLibre(), { productos: [[torta, 2]] });
        const linea = await ContenedorProducto.findOne({ where: { orden_id: orden.id } });
        await linea.update({ cantidad_recibido: 0, cantidad_preparando: 2 });
        const { body } = await subir(
            lote([op('QUITAR', orden.id, { linea: { tipo: 'producto', id: linea.id }, cantidad: 1 })])
        ).expect(200);
        expect(body.operaciones[0]).toMatchObject({ estado: 'CONFLICTO', motivo: 'ITEM_EN_PREPARACION' });
        expect((await linea.reload()).cantidad).toBe(2);
    });

    test('alguien agregó algo durante el corte: se cobra lo de la caja y quedan los avisos', async () => {
        const orden = await ordenEnLinea(await mesaLibre(), { productos: [[cafe, 1]] });
        const foto_en = new Date().toISOString();
        await new Promise((r) => setTimeout(r, 5));
        await caja
            .post('/ordenes-productos')
            .send({ orden_id: orden.id, producto_id: torta.id, cantidad: 1 })
            .expect(201);
        const { body } = await subir(
            lote(
                [
                    op(
                        'COBRAR',
                        orden.id,
                        { cobro: randomUUID(), pagos: [{ tipo: 'EFECTIVO', monto: 10 }], cierra: true },
                        hace(0.01)
                    )
                ],
                { foto_en }
            )
        ).expect(200);
        expect(body.operaciones[0]).toMatchObject({ estado: 'APLICADA' });
        expect(body.operaciones[0].avisos.map((a) => a.codigo)).toEqual(['CAMBIO_DURANTE_EL_CORTE', 'QUEDO_SALDO']);
        const { body: cuenta } = await caja.get(`/ordenes/${orden.id}/cuenta`).expect(200);
        expect(cuenta).toMatchObject({ estado: 'PARCIAL', pagado: 10, falta: 15 });
    });

    // #322 (encontrado en la prueba de corte, #321): las unidades se suman a la línea que ya existe, así
    // que no hay una fila nueva. Los demás casos, en su propio grupo más abajo.
    test('#322: sumar a una línea que ya estaba también deja CAMBIO_DURANTE_EL_CORTE', async () => {
        const orden = await ordenEnLinea(await mesaLibre(), { productos: [[cafe, 2]] });
        const foto_en = new Date().toISOString();
        await new Promise((r) => setTimeout(r, 5));
        await caja
            .post('/ordenes-productos')
            .send({ orden_id: orden.id, producto_id: cafe.id, cantidad: 1 })
            .expect(201);
        const cobro = { cobro: randomUUID(), pagos: [{ tipo: 'EFECTIVO', monto: 10 }], cierra: false };
        const { body } = await subir(lote([op('COBRAR', orden.id, cobro, hace(0.01))], { foto_en })).expect(200);
        expect(body.operaciones[0].avisos.map((a) => a.codigo)).toContain('CAMBIO_DURANTE_EL_CORTE');
    });

    test('una hora fuera del día se corrige al borde, con aviso', async () => {
        const mesa = await mesaLibre();
        const orden = randomUUID();
        const futuro = new Date(Date.now() + 60 * MINUTO).toISOString();
        const antes = new Date(Date.now() - 600 * MINUTO).toISOString();
        const { body } = await subir(
            lote([
                op('ABRIR_ORDEN', orden, { mesa_id: mesa.id, modo_juegos: 'TAMANO' }, antes),
                op('LIBERAR_MESA', orden, {}, futuro)
            ])
        ).expect(200);
        expect(body.operaciones[0].avisos).toEqual([
            { codigo: 'HORA_CORREGIDA', ocurrio_en: antes, aplicada: new Date(jornada.abierta_en).toISOString() }
        ]);
        expect(body.operaciones[1].avisos[0].codigo).toBe('HORA_CORREGIDA');
        const creada = await Orden.findOne({ where: { clave: orden }, paranoid: false });
        expect(creada.createdAt.toISOString()).toBe((await Jornada.findByPk(jornada.id)).abierta_en.toISOString());
    });

    test('el día de la foto ya no es el abierto: DIA_DISTINTO; con el día cerrado: DIA_CERRADO', async () => {
        const vieja = await Jornada.create({
            fecha: '2026-01-02',
            abierta_por: mesero.id,
            abierta_en: new Date('2026-01-02T12:00:00Z'),
            cerrada_por: mesero.id,
            cerrada_en: new Date('2026-01-02T23:00:00Z')
        });
        const mesa = await mesaLibre();
        const distinto = await subir(
            lote([op('ABRIR_ORDEN', randomUUID(), { mesa_id: mesa.id, modo_juegos: 'TAMANO' })], {
                jornada_id: vieja.id
            })
        ).expect(200);
        expect(distinto.body.operaciones[0]).toMatchObject({ estado: 'CONFLICTO', motivo: 'DIA_DISTINTO' });

        await jornada.update({ cerrada_en: new Date(), cerrada_por: mesero.id });
        try {
            const cerrado = await subir(
                lote([op('ABRIR_ORDEN', randomUUID(), { mesa_id: mesa.id, modo_juegos: 'TAMANO' })])
            ).expect(200);
            expect(cerrado.body.operaciones[0]).toMatchObject({ estado: 'CONFLICTO', motivo: 'DIA_CERRADO' });
        } finally {
            await jornada.update({ cerrada_en: null, cerrada_por: null });
        }
        expect((await Mesa.findByPk(mesa.id)).estado).toBe(0);
    });
});

// #322: sumar unidades a una línea que ya estaba no crea una fila (#124), así que el aviso tiene que mirar
// cuándo cambió la cantidad, no solo cuándo se creó o se quitó la línea.
describe('CAMBIO_DURANTE_EL_CORTE cuando cambia la cantidad de una línea que ya estaba (#322)', () => {
    const pausa = () => new Promise((r) => setTimeout(r, 5));

    // La hora de la foto: después de todo lo hecho hasta aquí y antes de lo que sigue
    async function tomarFoto() {
        await pausa();
        const foto_en = new Date().toISOString();
        await pausa();
        return foto_en;
    }

    const cobrar = (ordenId) =>
        op('COBRAR', ordenId, { cobro: randomUUID(), pagos: [{ tipo: 'EFECTIVO', monto: 5 }], cierra: false }, hace(0));

    // Sube una operación de la caja sobre la orden y devuelve los códigos de sus avisos
    async function avisosAlSubir(operacion, foto_en) {
        const { body } = await subir(lote([operacion], { foto_en })).expect(200);
        expect(body.operaciones[0]).toMatchObject({ estado: 'APLICADA' });
        return body.operaciones[0].avisos.map((a) => a.codigo);
    }

    // Una orden con 2 cafés pedidos antes de la foto
    async function ordenConDosCafes() {
        const orden = await ordenEnLinea(await mesaLibre(), { productos: [[cafe, 2]] });
        const linea = await ContenedorProducto.findOne({ where: { orden_id: orden.id } });
        return { orden, linea, foto_en: await tomarFoto() };
    }

    async function ordenConEntrada(personas) {
        const orden = await ordenEnLinea(await mesaLibre());
        await Orden.update({ modo_juegos: 'ENTRADA', precio_entrada: 10 }, { where: { id: orden.id } });
        await caja.put(`/ordenes/${orden.id}/entrada`).send({ personas }).expect(200);
        return orden;
    }

    test.each([3, 1])('otro dispositivo cambia la cantidad de 2 a %i: queda el aviso', async (cantidad) => {
        const { orden, linea, foto_en } = await ordenConDosCafes();
        await caja.put(`/ordenes-productos/${linea.id}`).send({ cantidad }).expect(200);
        expect(await avisosAlSubir(cobrar(orden.id), foto_en)).toEqual(['CAMBIO_DURANTE_EL_CORTE']);
    });

    test('otro dispositivo suma personas a la entrada que ya estaba: queda el aviso', async () => {
        const orden = await ordenConEntrada(2);
        const foto_en = await tomarFoto();
        await caja.put(`/ordenes/${orden.id}/entrada`).send({ personas: 3 }).expect(200);
        expect(await ContenedorJuego.count({ where: { orden_id: orden.id } })).toBe(1);
        expect(await avisosAlSubir(cobrar(orden.id), foto_en)).toEqual(['CAMBIO_DURANTE_EL_CORTE']);
    });

    // Lo que no es un pedido nuevo no avisa: un aviso que sale siempre se deja de leer
    test('el avance de cocina y un cambio de comentario no son un cambio de la orden: sin aviso', async () => {
        const { orden, linea, foto_en } = await ordenConDosCafes();
        await caja.put(`/ordenes-productos/${linea.id}`).send({ cantidad: 2, comentario: 'Sin azúcar' }).expect(200);
        await (
            await comoRol('CAFETERIA')
        )
            .post(`/comandas/${linea.id}/preparar`)
            .send({ desde: 'PENDIENTE', hacia: 'PREPARANDO', cantidad: 1 })
            .expect(200);
        await linea.reload();
        expect(linea).toMatchObject({ cantidad: 2, cantidad_preparando: 1, comentario: 'Sin azúcar' });
        expect(linea.updatedAt.getTime()).toBeGreaterThan(new Date(foto_en).getTime());
        expect(await avisosAlSubir(cobrar(orden.id), foto_en)).toEqual([]);
    });

    test('devolver un juego no es un cambio de la orden: sin aviso', async () => {
        const juego = await juegoConPrecio('Juego devuelto en el corte', 20);
        const orden = await ordenEnLinea(await mesaLibre());
        await caja.post('/ordenes-juegos').send({ orden_id: orden.id, juego_id: juego.id, cantidad: 1 }).expect(201);
        const foto_en = await tomarFoto();
        const { id } = await ContenedorJuego.findOne({ where: { orden_id: orden.id } });
        await caja.patch(`/ordenes-juegos/${id}/terminar`).expect(200);
        expect(await avisosAlSubir(cobrar(orden.id), foto_en)).toEqual([]);
    });

    test('unidades sumadas antes de la foto: sin aviso', async () => {
        const orden = await ordenEnLinea(await mesaLibre(), {
            productos: [
                [cafe, 2],
                [cafe, 1]
            ]
        });
        expect(await avisosAlSubir(cobrar(orden.id), await tomarFoto())).toEqual([]);
    });

    test('lo que la propia caja quitó en un lote anterior no avisa en el siguiente', async () => {
        const { orden, linea, foto_en } = await ordenConDosCafes();
        const quitar = op('QUITAR', orden.id, { linea: { tipo: 'producto', id: linea.id }, cantidad: 1 }, hace(0));
        expect(await avisosAlSubir(quitar, foto_en)).toEqual([]);
        expect((await linea.reload()).cantidad).toBe(1);
        expect(await avisosAlSubir(cobrar(orden.id), foto_en)).toEqual([]);
    });
});

describe('IMPRIMIR sin internet (#311)', () => {
    test('suma id y UUID de un lote anterior, acota la hora y no duplica al reintentar', async () => {
        const { id } = await ordenEnLinea(await mesaLibre());
        const uuid = randomUUID();
        const pedir = op('PEDIR', id, {
            pedido: randomUUID(),
            lineas: [{ uuid, producto_id: cafe.id, cantidad: 3, precio: 10 }]
        });
        const primera = await subir(lote([pedir])).expect(200);
        const linea = primera.body.operaciones[0].ids[uuid];
        const imprimir = op(
            'IMPRIMIR',
            id,
            {
                zona: ' Cafetería ',
                lineas: [
                    { linea: { tipo: 'producto', uuid }, cantidad: 1 },
                    { linea: { tipo: 'producto', id: linea }, cantidad: 1 }
                ]
            },
            hace(240)
        );
        const cuerpo = lote([imprimir]);
        await subir(cuerpo).expect(200);
        await subir(cuerpo).expect(200);
        await subir(lote([imprimir])).expect(200);
        const { body } = await caja.get(`/ordenes/${id}/impresiones`).expect(200);
        expect(body.lineas).toMatchObject([{ id: linea, cantidad_impresa: 2, pendiente: 1 }]);
        expect(body.impresiones).toMatchObject([
            {
                clave: imprimir.clave,
                tipo: 'IMPRESION',
                zona: 'CAFETERIA',
                empleado: { id: mesero.id },
                ocurrio_en: jornada.abierta_en.toISOString(),
                lineas: [{ linea, cantidad: 2 }]
            }
        ]);
    });

    test('conserva el papel de una línea quitada en el grupo y avisa de ambos problemas', async () => {
        const { id } = await ordenEnLinea(await mesaLibre());
        const linea = { tipo: 'producto', uuid: randomUUID() };
        const { body } = await subir(
            lote([
                op('PEDIR', id, {
                    pedido: randomUUID(),
                    lineas: [{ uuid: linea.uuid, producto_id: cafe.id, cantidad: 1, precio: 10 }]
                }),
                op('QUITAR', id, { linea, cantidad: 1 }),
                op('IMPRIMIR', id, { zona: 'COCINA', lineas: [{ linea, cantidad: 1 }] })
            ])
        ).expect(200);
        const producto = body.operaciones[0].ids[linea.uuid];
        expect(body.operaciones[2].avisos).toEqual([
            { codigo: 'ZONA_DISTINTA', lineas: [producto] },
            { codigo: 'IMPRESO_DE_MAS', linea: producto, pendiente: 0, impresa: 1 }
        ]);
        const historial = await caja.get(`/ordenes/${id}/impresiones`).expect(200);
        expect(historial.body.impresiones).toMatchObject([{ lineas: [{ linea: producto, cantidad: 1 }] }]);
    });

    test.each([1, 2])('compara la clave con el papel registrado en línea al subir %i unidades', async (cantidad) => {
        const { id } = await ordenEnLinea(await mesaLibre(), { productos: [[cafe, 2]] });
        const linea = await ContenedorProducto.findOne({ where: { orden_id: id } });
        const imprimir = op('IMPRIMIR', id, {
            zona: 'CAFETERIA',
            lineas: [{ linea: { tipo: 'producto', id: linea.id }, cantidad }]
        });
        const ruta = `/ordenes/${id}/impresiones`;
        await caja
            .post(ruta)
            .send({ clave: imprimir.clave, zona: 'CAFETERIA', lineas: [{ linea: linea.id, cantidad: 1 }] })
            .expect(201);
        const { body } = await subir(lote([imprimir])).expect(200);
        expect(body.operaciones[0].estado).toBe('APLICADA');
        expect(body.operaciones[0].avisos.some((a) => a.codigo === 'IMPRESION_CLAVE_USADA')).toBe(cantidad !== 1);
        expect((await caja.get(ruta)).body.impresiones).toHaveLength(1);
    });

    test.each([true, false])('omite juegos y líneas ajenas (con producto válido: %s)', async (conProducto) => {
        const { id } = await ordenEnLinea(await mesaLibre(), { productos: [[cafe, 1]] });
        const producto = await ContenedorProducto.findOne({ where: { orden_id: id } });
        const ausente = { tipo: 'producto', uuid: randomUUID() };
        const lineas = [
            { linea: { tipo: 'juego', id: 1 }, cantidad: 1 },
            { linea: ausente, cantidad: 1 }
        ];
        if (conProducto) lineas.push({ linea: { tipo: 'producto', id: producto.id }, cantidad: 1 });
        const imprimir = op('IMPRIMIR', id, { zona: 'CAFETERIA', lineas });
        const { body } = await subir(lote([imprimir])).expect(200);
        expect(body.operaciones[0]).toMatchObject({
            estado: 'APLICADA',
            avisos: expect.arrayContaining([
                { codigo: 'IMPRESION_JUEGO' },
                { codigo: 'IMPRESION_LINEA_NO_EXISTE', linea: ausente }
            ])
        });
        const historial = await caja.get(`/ordenes/${id}/impresiones`).expect(200);
        expect(historial.body.impresiones).toMatchObject(
            conProducto ? [{ lineas: [{ linea: producto.id, cantidad: 1 }] }] : []
        );
    });

    test('una zona inválida no impide cobrar la misma orden en el lote (#315)', async () => {
        const { id } = await ordenEnLinea(await mesaLibre(), { productos: [[cafe, 1]] });
        const producto = await ContenedorProducto.findOne({ where: { orden_id: id } });
        const imprimir = op('IMPRIMIR', id, {
            zona: 'Barra',
            lineas: [{ linea: { tipo: 'producto', id: producto.id }, cantidad: 1 }]
        });
        const cobrar = op('COBRAR', id, {
            cobro: randomUUID(),
            pagos: [{ tipo: 'EFECTIVO', monto: 10 }],
            cierra: true
        });
        const { body } = await subir(lote([imprimir, cobrar])).expect(200);
        expect(body.operaciones).toMatchObject([
            {
                estado: 'APLICADA',
                avisos: expect.arrayContaining([{ codigo: 'IMPRESION_ZONA_INVALIDA', zona: 'BARRA' }])
            },
            { estado: 'APLICADA' }
        ]);
        expect((await caja.get(`/ordenes/${id}/impresiones`).expect(200)).body.impresiones).toEqual([]);
        expect((await caja.get(`/ordenes/${id}/cuenta`).expect(200)).body).toMatchObject({
            estado: 'COBRADA',
            pagado: 10
        });
    });
});
