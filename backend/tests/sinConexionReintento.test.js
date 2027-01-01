'use strict';

// Reintentar una orden en conflicto del modo sin internet o aplicarla en otra orden o mesa (#302, ADR-016
// decisión 16).
const { randomUUID } = require('crypto');
const { anonimo, comoRol, iniciarSesion, USUARIOS } = require('./soporte/api');
const { mesaLibre, juegoConPrecio } = require('./soporte/datos');
const {
    sequelize,
    Producto,
    Jornada,
    Mesa,
    Piso,
    Orden,
    Pedido,
    Cobro,
    Descuento,
    Empleado,
    ContenedorProducto,
    ContenedorJuego,
    ContenedorTransaccion,
    OperacionSinConexion
} = require('../src/models');

const LOTES = '/sin-conexion/lotes';
const REVISION = '/sin-conexion/revision';
const REINTENTAR = '/sin-conexion/revision/reintentar';
const RESOLVER = '/sin-conexion/revision/resolver';
const MINUTO = 60 * 1000;
const RONDAS = 6;

let caja; // el cajero: sube los lotes y trabaja en línea
let admin;
let adminFila;
let mesero;
let cajero;
let tokenMesero; // la sesión que estaba abierta en la caja durante el corte
let tokenCajero;
let jornada;
let cafe; // 10 Bs

const hace = (minutos) => new Date(Date.now() - minutos * MINUTO).toISOString();

beforeAll(async () => {
    caja = await comoRol('CAJERO');
    admin = await comoRol('ADMIN');
    tokenMesero = await iniciarSesion('MESERO');
    tokenCajero = await iniciarSesion('CAJERO');
    [adminFila, mesero, cajero] = await Promise.all(
        ['ADMIN', 'MESERO', 'CAJERO'].map((rol) => Empleado.findOne({ where: { ci: USUARIOS[rol].ci } }))
    );
    jornada = await Jornada.findOne({ where: { cerrada_en: null } });
    await jornada.update({ abierta_en: new Date(Date.now() - 180 * MINUTO) });
    cafe = await Producto.create({ nombre: 'Café reintento', precio: 10, zona: 'CAFETERIA' });
});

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
const abrir = (orden, mesa, datos = {}) =>
    op('ABRIR_ORDEN', orden, { mesa_id: mesa.id, modo_juegos: 'TAMANO', ...datos });
const pedir = (orden, cantidad = 1, { uuid = randomUUID(), precio = 10 } = {}) =>
    op('PEDIR', orden, { pedido: randomUUID(), lineas: [{ uuid, producto_id: cafe.id, cantidad, precio }] });
const cobrar = (orden, monto, cierra = true) =>
    op('COBRAR', orden, { cobro: randomUUID(), pagos: [{ tipo: 'EFECTIVO', monto }], cierra });

const subir = async (cuerpo) => (await caja.post(LOTES).send(cuerpo).expect(200)).body;
const reintentar = (orden, destino) => admin.post(REINTENTAR).send({ orden: String(orden), destino });
const reintentarOk = async (orden, destino) => (await reintentar(orden, destino).expect(200)).body;

const filasDe = (orden) =>
    OperacionSinConexion.findAll({
        where: { orden_ref: String(orden) },
        order: [
            ['lote_id', 'ASC'],
            ['posicion', 'ASC']
        ]
    });
const enRevision = async (orden, estado = 'pendientes') =>
    (await admin.get(`${REVISION}?estado=${estado}`).expect(200)).body.ordenes.find((g) => g.orden === String(orden));
const codigos = (filas) => filas.flatMap((f) => f.avisos.map((a) => a.codigo));

// Una orden abierta en línea en esa mesa, con `cafes` cafés
async function ordenEnLinea(mesa, cafes = 0) {
    const { body } = await caja.post('/ordenes').send({ mesa_id: mesa.id }).expect(201);
    if (cafes > 0) await agregarCafes(body.orden.id, cafes);
    return body.orden;
}
const agregarCafes = (ordenId, cantidad) =>
    caja.post('/ordenes-productos').send({ orden_id: ordenId, producto_id: cafe.id, cantidad }).expect(201);

const cerrarDirecto = () => jornada.update({ cerrada_en: new Date(), cerrada_por: cajero.id });
const reabrirDirecto = () => jornada.update({ cerrada_en: null, cerrada_por: null, resumen: null });

// La caja abrió una orden sin internet en una mesa que un mesero ocupó en línea: MESA_OCUPADA
async function mesaOcupada(operaciones = [], { cafesEnLinea = 0, datos = {} } = {}) {
    const mesa = await mesaLibre();
    const enLinea = await ordenEnLinea(mesa, cafesEnLinea);
    const orden = randomUUID();
    const cuerpo = lote([abrir(orden, mesa, datos), ...operaciones.map((crear) => crear(orden))]);
    const { operaciones: subidas } = await subir(cuerpo);
    expect(subidas[0]).toMatchObject({ estado: 'CONFLICTO', motivo: 'MESA_OCUPADA' });
    return { mesa, enLinea, orden, cuerpo };
}

// Nada de la orden de la caja quedó en el sistema
async function comprobarQueNoQuedoNada(orden) {
    const filas = await filasDe(orden);
    expect(filas.map((f) => f.estado)).toEqual(filas.map(() => 'CONFLICTO'));
    expect(await Orden.count({ where: { clave: orden }, paranoid: false })).toBe(0);
    const pedidos = filas.filter((f) => f.tipo === 'PEDIR').map((f) => f.datos.pedido);
    expect(await Pedido.count({ where: { clave: pedidos } })).toBe(0);
    const cobros = filas.filter((f) => f.tipo === 'COBRAR').map((f) => f.datos.cobro);
    expect(await Cobro.count({ where: { clave: cobros } })).toBe(0);
    return filas;
}

describe('quién puede y qué se pide', () => {
    test('sin sesión 401; sin sin_conexion.resolver 403', async () => {
        await anonimo.post(REINTENTAR).send({ orden: '1' }).expect(401);
        for (const rol of ['CAJERO', 'MESERO', 'COCINA', 'CAFETERIA']) {
            await (await comoRol(rol)).post(REINTENTAR).send({ orden: '1' }).expect(403);
        }
    });

    test('datos inválidos 400; una orden que la caja no subió 404', async () => {
        for (const cuerpo of [
            {},
            { orden: 5 },
            { orden: 'mesa 3' },
            { orden: '5', destino: {} },
            { orden: '5', destino: 'x' },
            { orden: '5', destino: { mesa_id: '3' } },
            { orden: '5', destino: { mesa_id: 3_000_000_000 } },
            { orden: '5', destino: { mesa_id: 1, orden_id: 1 } }
        ]) {
            await admin.post(REINTENTAR).send(cuerpo).expect(400);
        }
        expect((await reintentar(randomUUID()).expect(404)).body.codigo).toBe('NO_EXISTE');
    });
});

describe('reintentar donde decía la caja', () => {
    afterEach(reabrirDirecto);

    test('DIA_CERRADO y el día reabierto: se aplica con la hora, los precios y la sesión de la caja', async () => {
        const mesa = await mesaLibre();
        const orden = randomUUID();
        // El café se vendió a 8 (precio de la foto) aunque el catálogo diga 10
        const cuerpo = lote([
            { ...abrir(orden, mesa), ocurrio_en: hace(50) },
            { ...pedir(orden, 2, { precio: 8 }), ocurrio_en: hace(49) },
            { ...cobrar(orden, 16), ocurrio_en: hace(40) }
        ]);
        await cerrarDirecto();
        expect((await subir(cuerpo)).operaciones.map((o) => o.motivo)).toEqual(Array(3).fill('DIA_CERRADO'));
        const datosAntes = (await filasDe(orden)).map((f) => f.datos);

        // Con el día todavía cerrado sigue en conflicto, y queda quién lo intentó
        expect(await reintentarOk(orden)).toMatchObject({ estado: 'CONFLICTO', motivo: 'DIA_CERRADO', operaciones: 3 });
        const intentadas = await comprobarQueNoQuedoNada(orden);
        expect(intentadas[0]).toMatchObject({ reintentada_por: adminFila.id, destino_orden_id: null });

        await reabrirDirecto();
        const antes = new Date();
        const res = await reintentarOk(orden);
        expect(res).toMatchObject({ estado: 'APLICADA', motivo: null, mensaje: null, operaciones: 3, avisos: 1 });

        const creada = await Orden.findOne({ where: { clave: orden } });
        expect(res.orden_id).toBe(creada.id);
        expect(creada).toMatchObject({ finalizado: true, total: '16.00', mesa_id: mesa.id });
        expect(creada.createdAt.toISOString()).toBe(cuerpo.operaciones[0].ocurrio_en);
        expect(creada.cobrada_en.toISOString()).toBe(cuerpo.operaciones[2].ocurrio_en);
        const linea = await ContenedorProducto.findOne({ where: { orden_id: creada.id } });
        expect(linea).toMatchObject({ precio_unitario: '8.00', cantidad: 2, cantidad_enviado: 2 });
        const cobro = await Cobro.findOne({ where: { orden_id: creada.id } });
        expect(cobro.registrado_por).toBe(mesero.id);
        expect((await Mesa.findByPk(mesa.id)).estado).toBe(0);

        const filas = await filasDe(orden);
        for (const fila of filas) {
            // El motivo queda: dice por qué hubo que reintentarla
            expect(fila).toMatchObject({
                estado: 'APLICADA',
                motivo: 'DIA_CERRADO',
                mensaje: null,
                orden_id: creada.id,
                reintentada_por: adminFila.id,
                resuelta_en: null
            });
            expect(fila.reintentada_en.getTime()).toBeGreaterThanOrEqual(antes.getTime());
        }
        // Lo que registró la caja no se toca
        expect(filas.map((f) => f.datos)).toEqual(datosAntes);

        // Lo que quedó con avisos se revisa como siempre; lo demás ya está resuelto
        expect((await enRevision(orden)).operaciones.map((o) => o.avisos.map((a) => a.codigo))).toEqual([
            ['PRECIO_DISTINTO']
        ]);
        const resuelto = await enRevision(orden, 'resueltas');
        expect(resuelto.operaciones.map((o) => [o.tipo, o.reintentada_por.nombre, o.destino])).toEqual([
            ['ABRIR_ORDEN', adminFila.nombre, null],
            ['COBRAR', adminFila.nombre, null]
        ]);

        // La caja vuelve a subir lo mismo (perdió la respuesta) y el administrador vuelve a apretar: nada nuevo
        const otraVez = await subir(cuerpo);
        expect(otraVez.operaciones.map((o) => [o.estado, o.repetida])).toEqual(Array(3).fill(['APLICADA', true]));
        expect((await reintentar(orden).expect(409)).body.codigo).toBe('SIN_CONFLICTOS');
        expect(await Cobro.count({ where: { orden_id: creada.id } })).toBe(1);
    });

    test('si vuelve a fallar queda el motivo nuevo y nada a medias', async () => {
        const mesa = await mesaLibre();
        const orden = randomUUID();
        await cerrarDirecto();
        await subir(lote([abrir(orden, mesa), pedir(orden, 2), cobrar(orden, 5, false)]));
        await reabrirDirecto();
        await ordenEnLinea(mesa);

        expect(await reintentarOk(orden)).toMatchObject({ estado: 'CONFLICTO', motivo: 'MESA_OCUPADA' });
        const filas = await comprobarQueNoQuedoNada(orden);
        expect(filas.map((f) => f.motivo)).toEqual(['MESA_OCUPADA', 'ORDEN_EN_CONFLICTO', 'ORDEN_EN_CONFLICTO']);
        expect(filas[1].mensaje).toContain('MESA_OCUPADA');
        expect((await enRevision(orden)).conflictos).toBe(3);
    });

    test('falla la última operación: se deshace lo anterior; corregida la causa, entra todo', async () => {
        const mesa = await mesaLibre();
        const enLinea = await ordenEnLinea(mesa, 2);
        const linea = await ContenedorProducto.findOne({ where: { orden_id: enLinea.id } });
        // Durante el corte alguien quitó un café: la caja descontó 2 y cobró 18
        await caja.put(`/ordenes-productos/${linea.id}`).send({ cantidad: 1 }).expect(200);
        const descuento = randomUUID();
        await subir(
            lote([op('DESCONTAR', enLinea.id, { descuento, monto: 2, motivo: 'Demora' }), cobrar(enLinea.id, 18)])
        );

        expect(await reintentarOk(enLinea.id)).toMatchObject({ estado: 'CONFLICTO', motivo: 'PAGO_SUPERA' });
        expect(await Descuento.count({ where: { clave: descuento }, paranoid: false })).toBe(0);
        const filas = await filasDe(enLinea.id);
        expect(filas.map((f) => f.motivo)).toEqual(['ORDEN_EN_CONFLICTO', 'PAGO_SUPERA']);
        expect(filas[1].resultado.datos).toMatchObject({ a_cobrar: 8 });

        await caja.put(`/ordenes-productos/${linea.id}`).send({ cantidad: 2 }).expect(200);
        expect(await reintentarOk(enLinea.id)).toMatchObject({ estado: 'APLICADA', orden_id: enLinea.id });
        expect(await Orden.findByPk(enLinea.id)).toMatchObject({ finalizado: true, total: '18.00' });
        expect((await Mesa.findByPk(mesa.id)).estado).toBe(0);
        // La orden cambió después de la foto: se avisa, como en la subida
        expect(codigos(await filasDe(enLinea.id))).toEqual(['CAMBIO_DURANTE_EL_CORTE']);
    });

    test('van juntas las operaciones de todos los lotes, en orden y cada una con su sesión', async () => {
        const { orden } = await mesaOcupada([(o) => pedir(o, 3)]);
        // Otro lote, con otra persona en la caja: cobró todo. La orden ya no necesita la mesa.
        const segundo = await subir(lote([cobrar(orden, 30)], { sesion: tokenCajero }));
        expect(segundo.operaciones[0].motivo).toBe('ORDEN_EN_CONFLICTO');

        expect(await reintentarOk(orden)).toMatchObject({ estado: 'APLICADA', operaciones: 3, avisos: 0 });
        const creada = await Orden.findOne({ where: { clave: orden } });
        expect(creada).toMatchObject({ finalizado: true, total: '30.00', abierta_por: mesero.id });
        expect((await Pedido.findOne({ where: { orden_id: creada.id } })).empleado_id).toBe(mesero.id);
        expect((await Cobro.findOne({ where: { orden_id: creada.id } })).registrado_por).toBe(cajero.id);
    });

    test('lo que cambió el propio reintento no avisa CAMBIO_DURANTE_EL_CORTE en la subida siguiente', async () => {
        const enLinea = await ordenEnLinea(await mesaLibre(), 2);
        const linea = await ContenedorProducto.findOne({ where: { orden_id: enLinea.id } });
        const quitar = op('QUITAR', enLinea.id, { linea: { tipo: 'producto', id: linea.id }, cantidad: 1 });
        await cerrarDirecto();
        await subir(lote([quitar], { foto_en: new Date().toISOString() }));
        await reabrirDirecto();
        expect(await reintentarOk(enLinea.id)).toMatchObject({ estado: 'APLICADA', avisos: 0 });
        const { operaciones } = await subir(lote([cobrar(enLinea.id, 10)]));
        expect(operaciones[0]).toMatchObject({ estado: 'APLICADA', avisos: [] });
    });
});

describe('MESA_OCUPADA: aplicar en otra mesa', () => {
    test('la orden se abre en la mesa elegida y queda qué se eligió, sin tocar lo de la caja', async () => {
        const { orden, mesa } = await mesaOcupada([(o) => pedir(o, 2)]);
        const otra = await mesaLibre();
        const { body: revision } = await admin.get(REVISION).expect(200);
        expect(revision.ordenes.find((g) => g.orden === orden).puede_elegir_destino).toBe(true);
        expect(revision.destinos.mesas.map((m) => m.id)).toContain(otra.id);
        expect(revision.destinos.mesas.map((m) => m.id)).not.toContain(mesa.id);

        expect(await reintentarOk(orden, { mesa_id: otra.id })).toMatchObject({ estado: 'APLICADA', operaciones: 2 });
        const creada = await Orden.findOne({ where: { clave: orden } });
        // #46: la abrió quien estaba en la caja, no el administrador que reintenta
        expect(creada).toMatchObject({
            mesa_id: otra.id,
            finalizado: false,
            total: '20.00',
            abierta_por: mesero.id
        });
        expect((await Mesa.findByPk(otra.id)).estado).toBe(1);

        const filas = await filasDe(orden);
        expect(filas[0].datos.mesa_id).toBe(mesa.id);
        for (const fila of filas) {
            expect(fila).toMatchObject({
                destino_mesa_id: otra.id,
                destino_orden_id: null,
                reintentada_por: adminFila.id,
                motivo: expect.any(String)
            });
        }
        expect((await enRevision(orden, 'resueltas')).operaciones[0].destino).toEqual({
            orden_id: null,
            mesa: { id: otra.id, nombre: otra.nombre, numero: otra.numero, etiqueta: `Mesa ${otra.numero}` }
        });

        // Lo que la caja suba después de esa orden va a la misma
        const { operaciones } = await subir(lote([cobrar(orden, 20)]));
        expect(operaciones[0]).toMatchObject({ estado: 'APLICADA', orden_id: creada.id });
        expect((await Mesa.findByPk(otra.id)).estado).toBe(0);
    });

    test('la mesa elegida también se ocupó: sigue en conflicto, y se puede elegir de nuevo', async () => {
        const { orden } = await mesaOcupada([pedir]);
        const ocupada = await mesaLibre();
        await ordenEnLinea(ocupada);
        const res = await reintentarOk(orden, { mesa_id: ocupada.id });
        expect(res).toMatchObject({ estado: 'CONFLICTO', motivo: 'MESA_OCUPADA' });
        expect(res.mensaje).toContain('elegida');
        await comprobarQueNoQuedoNada(orden);
        expect(await reintentarOk(orden, { mesa_id: (await mesaLibre()).id })).toMatchObject({ estado: 'APLICADA' });
    });

    test('una mesa que no existe es 404 y una desactivada, o de un piso desactivado, 409: no cambia nada', async () => {
        const { orden } = await mesaOcupada();
        expect((await reintentar(orden, { mesa_id: 999_999 }).expect(404)).body.codigo).toBe('NO_EXISTE');
        const inactiva = await mesaLibre({ activo: false });
        const cerrado = await Piso.create({ nombre: 'Piso cerrado', numero: 77, activo: false });
        const enPisoCerrado = await mesaLibre({ piso_id: cerrado.id });
        for (const mesa of [inactiva, enPisoCerrado]) {
            expect((await reintentar(orden, { mesa_id: mesa.id }).expect(409)).body.codigo).toBe('MESA_DESACTIVADA');
        }
        expect((await filasDe(orden))[0]).toMatchObject({ motivo: 'MESA_OCUPADA', reintentada_en: null });
    });

    test('solo se elige destino si la mesa estaba ocupada', async () => {
        const inexistente = 900_001;
        await subir(lote([pedir(inexistente)]));
        expect((await enRevision(inexistente)).puede_elegir_destino).toBe(false);
        const res = await reintentar(inexistente, { mesa_id: (await mesaLibre()).id }).expect(409);
        expect(res.body.codigo).toBe('DESTINO_NO_CORRESPONDE');
        expect(await reintentarOk(inexistente)).toMatchObject({ estado: 'CONFLICTO', motivo: 'ORDEN_NO_EXISTE' });
    });
});

describe('MESA_OCUPADA: aplicar en otra orden abierta', () => {
    test('lo de la caja entra en líneas nuevas, con su cobro, y lo que falta queda avisado', async () => {
        const uuid = randomUUID();
        const { orden, enLinea, mesa } = await mesaOcupada([(o) => pedir(o, 2, { uuid })], { cafesEnLinea: 1 });
        // La caja siguió: quitó uno y cobró lo suyo (otro lote)
        await subir(
            lote([
                op('QUITAR', orden, { linea: { tipo: 'producto', uuid }, cantidad: 1 }),
                op('DESCONTAR', orden, { descuento: randomUUID(), monto: 1, motivo: 'Demora' }),
                cobrar(orden, 9)
            ])
        );
        const { body: revision } = await admin.get(REVISION).expect(200);
        expect(revision.destinos.ordenes.find((o) => o.id === enLinea.id)).toEqual({
            id: enLinea.id,
            total: 10,
            mesa: { id: mesa.id, nombre: mesa.nombre, numero: mesa.numero, etiqueta: `Mesa ${mesa.numero}` }
        });

        const res = await reintentarOk(orden, { orden_id: enLinea.id });
        expect(res).toMatchObject({ estado: 'APLICADA', orden_id: enLinea.id, operaciones: 5, avisos: 1 });
        // No se abrió otra orden, y la línea que ya estaba no cambió
        expect(await Orden.count({ where: { clave: orden }, paranoid: false })).toBe(0);
        // #46: la orden elegida sigue a nombre de quien la abrió en línea, no de la sesión de la caja
        expect((await Orden.findByPk(enLinea.id)).abierta_por).toBe(cajero.id);
        const lineas = await ContenedorProducto.findAll({ where: { orden_id: enLinea.id }, order: [['id', 'ASC']] });
        expect(lineas.map((l) => [l.cantidad, l.pedido_id !== null])).toEqual([
            [1, false],
            [1, true]
        ]);
        const { body: cuenta } = await caja.get(`/ordenes/${enLinea.id}/cuenta`).expect(200);
        expect(cuenta).toMatchObject({ estado: 'PARCIAL', total: 19, pagado: 9, falta: 10 });
        expect((await Mesa.findByPk(mesa.id)).estado).toBe(1);

        const filas = await filasDe(orden);
        expect(filas.map((f) => f.destino_orden_id)).toEqual(Array(5).fill(enLinea.id));
        expect(filas[0].datos.mesa_id).toBe(mesa.id);
        expect(codigos(filas)).toEqual(['QUEDO_SALDO']);
        expect((await enRevision(orden, 'resueltas')).operaciones[0].destino).toEqual({
            orden_id: enLinea.id,
            mesa: { id: mesa.id, nombre: mesa.nombre, numero: mesa.numero, etiqueta: `Mesa ${mesa.numero}` }
        });

        // Lo que la caja suba después con el UUID de su orden va a la orden elegida
        const { operaciones } = await subir(lote([cobrar(orden, 10)]));
        expect(operaciones[0]).toMatchObject({ estado: 'APLICADA', orden_id: enLinea.id });
        expect((await Orden.findByPk(enLinea.id)).finalizado).toBe(true);
        expect((await Mesa.findByPk(mesa.id)).estado).toBe(0);
    });

    test('una orden que no existe es 404; una que ya se cobró deja el conflicto con ese motivo', async () => {
        const { orden } = await mesaOcupada([pedir]);
        await reintentar(orden, { orden_id: 999_999 }).expect(404);
        const cobrada = await ordenEnLinea(await mesaLibre(), 1);
        await caja
            .post(`/ordenes/${cobrada.id}/cobros`)
            .send({ pagos: [{ tipo: 'EFECTIVO', monto: 10 }] })
            .expect(201);
        const res = await reintentarOk(orden, { orden_id: cobrada.id });
        expect(res).toMatchObject({ estado: 'CONFLICTO', motivo: 'ORDEN_COBRADA' });
        await comprobarQueNoQuedoNada(orden);
        expect((await enRevision(orden)).puede_elegir_destino).toBe(true);
    });

    test('un descuento de un porcentaje de toda la cuenta no se aplica en otra orden; en otra mesa, sí', async () => {
        const { orden, enLinea } = await mesaOcupada(
            [
                (o) => pedir(o, 2),
                (o) => op('DESCONTAR', o, { descuento: randomUUID(), porcentaje: 50, motivo: 'Cumpleaños' })
            ],
            { cafesEnLinea: 3 }
        );
        const res = await reintentarOk(orden, { orden_id: enLinea.id });
        expect(res).toMatchObject({ estado: 'CONFLICTO', motivo: 'DESCUENTO_EN_OTRA_ORDEN' });
        await comprobarQueNoQuedoNada(orden);
        expect((await Orden.findByPk(enLinea.id)).total).toBe('30.00');

        await reintentarOk(orden, { mesa_id: (await mesaLibre()).id });
        expect((await Orden.findOne({ where: { clave: orden } })).total).toBe('10.00');
    });

    test('la caja liberó su mesa: no se libera la orden elegida', async () => {
        const { orden, enLinea } = await mesaOcupada();
        await subir(lote([op('LIBERAR_MESA', orden)]));
        const res = await reintentarOk(orden, { orden_id: enLinea.id });
        expect(res).toMatchObject({ estado: 'CONFLICTO', motivo: 'LIBERAR_OTRA_ORDEN' });
        expect(await Orden.count({ where: { id: enLinea.id, finalizado: false } })).toBe(1);
        // Donde decía la caja no hace falta la mesa: se abrió y se liberó
        expect(await reintentarOk(orden)).toMatchObject({ estado: 'APLICADA' });
        expect(await Orden.count({ where: { id: enLinea.id, finalizado: false } })).toBe(1);
    });

    describe('con entrada por persona', () => {
        const entrada = (personas) => (o) => op('ENTRADA', o, { personas });
        const datos = { modo_juegos: 'ENTRADA', precio_entrada: 10 };
        const enModoEntrada = (ordenId, precio = 10) =>
            Orden.update({ modo_juegos: 'ENTRADA', precio_entrada: precio }, { where: { id: ordenId } });
        const personasDe = async (ordenId) =>
            (await ContenedorJuego.findAll({ where: { orden_id: ordenId, tipo: 'ENTRADA' } })).map((l) => l.cantidad);

        test('la orden elegida no tenía entradas: se cargan, y lo que sigue es de la caja', async () => {
            const { orden, enLinea } = await mesaOcupada([entrada(2), entrada(3)], { datos });
            await enModoEntrada(enLinea.id);
            expect(await reintentarOk(orden, { orden_id: enLinea.id })).toMatchObject({ estado: 'APLICADA' });
            expect(await personasDe(enLinea.id)).toEqual([3]);
            const { operaciones } = await subir(lote([entrada(4)(orden)]));
            expect(operaciones[0].estado).toBe('APLICADA');
            expect(await personasDe(enLinea.id)).toEqual([4]);
        });

        test('la orden elegida ya tenía entradas: no se reemplazan ni se suman (⚠ P-53)', async () => {
            const { orden, enLinea } = await mesaOcupada([entrada(2)], { datos });
            await enModoEntrada(enLinea.id);
            await caja.put(`/ordenes/${enLinea.id}/entrada`).send({ personas: 5 }).expect(200);
            const res = await reintentarOk(orden, { orden_id: enLinea.id });
            expect(res).toMatchObject({ estado: 'CONFLICTO', motivo: 'ENTRADA_YA_CARGADA' });
            expect(await personasDe(enLinea.id)).toEqual([5]);
        });

        test('la orden elegida cobra la entrada a otro precio: conflicto', async () => {
            const { orden, enLinea } = await mesaOcupada([entrada(2)], { datos });
            await enModoEntrada(enLinea.id, 15);
            const res = await reintentarOk(orden, { orden_id: enLinea.id });
            expect(res).toMatchObject({ estado: 'CONFLICTO', motivo: 'PRECIO_DE_ENTRADA_DISTINTO' });
            expect(await personasDe(enLinea.id)).toEqual([]);
        });

        test('la orden elegida cobra por tamaño, o la caja prestó un juego y la elegida cobra entrada', async () => {
            const porTamano = await mesaOcupada([entrada(2)], { datos });
            expect(await reintentarOk(porTamano.orden, { orden_id: porTamano.enLinea.id })).toMatchObject({
                estado: 'CONFLICTO',
                motivo: 'ORDEN_POR_TAMANO'
            });
            const juego = await juegoConPrecio('Juego reintento', 20);
            const conJuego = await mesaOcupada([
                (o) => op('PRESTAR_JUEGO', o, { linea: randomUUID(), juego_id: juego.id, precio: 20 })
            ]);
            await enModoEntrada(conJuego.enLinea.id);
            expect(await reintentarOk(conJuego.orden, { orden_id: conJuego.enLinea.id })).toMatchObject({
                estado: 'CONFLICTO',
                motivo: 'ORDEN_EN_MODO_ENTRADA'
            });
        });
    });
});

// Varias rondas: la primera casi nunca se cruza (ver soporte/carreras.js)
describe('carreras', () => {
    afterEach(async () => {
        const pendientes = await OperacionSinConexion.findAll({ where: { estado: 'CONFLICTO' } });
        if (pendientes.length > 0) {
            await admin
                .post(RESOLVER)
                .send({ operaciones: pendientes.map((o) => o.id), nota: 'Limpieza de la prueba' })
                .expect(200);
        }
        await reabrirDirecto();
    });

    // Un conflicto DIA_CERRADO con el día ya reabierto: al reintentarlo, se aplica
    async function listaParaReintentar() {
        const orden = randomUUID();
        const cuerpo = lote([abrir(orden, await mesaLibre()), pedir(orden, 2), cobrar(orden, 20)]);
        await cerrarDirecto();
        await subir(cuerpo);
        await reabrirDirecto();
        return { orden, cuerpo };
    }

    async function comprobarUnaVez(orden) {
        const creadas = await Orden.findAll({ where: { clave: orden } });
        expect(creadas).toHaveLength(1);
        expect(creadas[0]).toMatchObject({ total: '20.00', finalizado: true });
        expect(await ContenedorProducto.count({ where: { orden_id: creadas[0].id } })).toBe(1);
        expect(await Cobro.count({ where: { orden_id: creadas[0].id } })).toBe(1);
    }

    test('dos reintentos a la vez de la misma orden: uno aplica y el otro recibe 409', async () => {
        for (let ronda = 1; ronda <= RONDAS; ronda++) {
            const { orden } = await listaParaReintentar();
            const respuestas = await Promise.all([reintentar(orden), reintentar(orden)]);
            expect(respuestas.map((r) => r.status).sort()).toEqual([200, 409]);
            await comprobarUnaVez(orden);
        }
    });

    test('dos reintentos a la vez con destinos distintos: se aplica en uno solo', async () => {
        for (let ronda = 1; ronda <= RONDAS; ronda++) {
            const { orden, enLinea } = await mesaOcupada([(o) => pedir(o, 2)]);
            const otra = await mesaLibre();
            const respuestas = await Promise.all([
                reintentar(orden, { orden_id: enLinea.id }),
                reintentar(orden, { mesa_id: otra.id })
            ]);
            expect(respuestas.map((r) => r.status).sort()).toEqual([200, 409]);
            const pedido = (await filasDe(orden))[1].datos.pedido;
            expect(await Pedido.count({ where: { clave: pedido } })).toBe(1);
            const abiertaEnOtra = await Orden.count({ where: { clave: orden } });
            expect(await ContenedorProducto.count({ where: { orden_id: enLinea.id } })).toBe(1 - abiertaEnOtra);
            expect((await Mesa.findByPk(otra.id)).estado).toBe(abiertaEnOtra);
        }
    });

    test('un reintento y la misma subida a la vez aplican una sola vez', async () => {
        for (let ronda = 1; ronda <= RONDAS; ronda++) {
            const { orden, cuerpo } = await listaParaReintentar();
            const [reintento, subida] = await Promise.all([reintentar(orden), caja.post(LOTES).send(cuerpo)]);
            expect(reintento.body).toMatchObject({ estado: 'APLICADA' });
            expect(subida.status).toBe(200);
            await comprobarUnaVez(orden);
        }
    });

    test('un reintento y una subida nueva de esa orden a la vez: el cobro nuevo no se pierde ni se duplica', async () => {
        for (let ronda = 1; ronda <= RONDAS; ronda++) {
            const { orden } = await mesaOcupada([(o) => pedir(o, 2)]);
            const destino = { mesa_id: (await mesaLibre()).id };
            const [reintento, subida] = await Promise.all([
                reintentar(orden, destino),
                caja.post(LOTES).send(lote([cobrar(orden, 20)]))
            ]);
            expect(reintento.body).toMatchObject({ estado: 'APLICADA' });
            // Si la subida llegó antes, el reintento la incluyó; si llegó después, se aplicó sola
            expect(subida.status).toBe(200);
            expect((await filasDe(orden)).map((f) => f.estado)).toEqual(Array(3).fill('APLICADA'));
            await comprobarUnaVez(orden);
        }
    });

    test('un reintento y una resolución a la vez: o se aplica, o se descarta', async () => {
        for (let ronda = 1; ronda <= RONDAS; ronda++) {
            const { orden } = await listaParaReintentar();
            const operaciones = (await filasDe(orden)).map((f) => f.id);
            const [reintento, resolucion] = await Promise.all([
                reintentar(orden),
                admin.post(RESOLVER).send({ operaciones, nota: 'Se cargó a mano.' })
            ]);
            expect([reintento.status, resolucion.status].sort()).toEqual([200, 409]);
            const estado = reintento.status === 200 ? 'APLICADA' : 'DESCARTADA';
            expect((await filasDe(orden)).map((f) => f.estado)).toEqual(Array(3).fill(estado));
            expect(await Orden.count({ where: { clave: orden } })).toBe(reintento.status === 200 ? 1 : 0);
        }
    });

    test('un reintento y el cierre del día a la vez: el cierre cuenta el cobro o no cierra', async () => {
        // Las órdenes abiertas de las pruebas anteriores no dejarían cerrar
        await Orden.update({ finalizado: true, cobrada_en: new Date() }, { where: { finalizado: false } });
        for (let ronda = 1; ronda <= RONDAS; ronda++) {
            const { orden } = await listaParaReintentar();
            const [reintento, cierre] = await Promise.all([
                reintentar(orden),
                caja
                    .post('/jornadas/actual/cerrar')
                    .send({ ...USUARIOS.CAJERO, monto_contado: 0, cerrar_sin_entregar: true })
            ]);
            // El conflicto no deja cerrar: el cierre nunca le gana a un reintento que se puede aplicar
            expect(reintento.body).toMatchObject({ estado: 'APLICADA' });
            await comprobarUnaVez(orden);
            if (cierre.status !== 200) {
                expect(cierre.body.codigo).toBe('CONFLICTOS_SIN_RESOLVER');
                await caja
                    .post('/jornadas/actual/cerrar')
                    .send({ ...USUARIOS.CAJERO, monto_contado: 0, cerrar_sin_entregar: true })
                    .expect(200);
            }
            const { resumen } = await Jornada.findByPk(jornada.id);
            expect(resumen.ingresos).toBe(Number(await ContenedorTransaccion.sum('cantidad')));
            await reabrirDirecto();
        }
    });

    // El candado del cierre no deja llegar aquí por la ruta. Se cierra directo, bloqueando el día como el
    // cierre de verdad y mirando qué órdenes cobradas entran en su resumen, para probar que el reintento
    // también lo bloquea: si se aplicó, el cierre lo tuvo que ver.
    test('el día se cierra durante el reintento: se aplicó antes, o queda DIA_CERRADO sin nada a medias', async () => {
        for (let ronda = 1; ronda <= RONDAS; ronda++) {
            const { orden } = await listaParaReintentar();
            const cerrarMirando = sequelize.transaction(async (transaction) => {
                await Jornada.findByPk(jornada.id, { transaction, lock: transaction.LOCK.UPDATE });
                const vistas = await Orden.count({ where: { clave: orden }, transaction });
                // Tiempo de sobra para que un reintento sin bloqueo se aplique sin que el cierre lo vea
                await new Promise((listo) => setTimeout(listo, 150));
                await jornada.update({ cerrada_en: new Date(), cerrada_por: cajero.id }, { transaction });
                return vistas;
            });
            const [{ body }, vistas] = await Promise.all([reintentar(orden), cerrarMirando]);
            expect(vistas).toBe(body.estado === 'APLICADA' ? 1 : 0);
            if (body.estado === 'APLICADA') {
                await comprobarUnaVez(orden);
            } else {
                expect(body).toMatchObject({ estado: 'CONFLICTO', motivo: 'DIA_CERRADO' });
                await comprobarQueNoQuedoNada(orden);
            }
            await reabrirDirecto();
        }
    });
});
