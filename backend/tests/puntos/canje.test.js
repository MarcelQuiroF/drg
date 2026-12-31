'use strict';

// Canje de Dragomonedas como descuento (#249; plan de #244, decisiones D4 a D7 y D10 a D12; ADR-015).
// Un canje es un descuento de la orden más una operación CANJE que resta monedas a un número, en la
// misma transacción. Lo canjeado vive mientras viva su descuento. La migración se prueba en
// tests/infraestructura/migracionCanje.test.js.
//
// Desde #382 el descuento es monedas × valor (ADR-018). Casi todas las pruebas usan 0.50 Bs por moneda, para canjear
// varias en una cuenta chica; las del valor (20 Bs, el de prueba) están en su propio bloque.
const { randomUUID } = require('crypto');
const { comoRol, comoRolEnPedidos, cobrarEnEfectivo } = require('../soporte/api');
const { producto, juegoConPrecio, mesaLibre } = require('../soporte/datos');
const { comprobarSaldos } = require('../soporte/puntos');
const { Cliente, Descuento, MovimientoPuntos, Orden, OperacionPuntos, sequelize } = require('../../src/models');

const PEDIDOS = 8;
const MOTIVO = 'Canje de Dragomonedas';

let mesero;
let cajero;
let admin;
let cocina;
let meseroPwa;
let juego15;

beforeAll(async () => {
    mesero = await comoRol('MESERO');
    cajero = await comoRol('CAJERO');
    admin = await comoRol('ADMIN');
    cocina = await comoRol('COCINA');
    meseroPwa = await comoRolEnPedidos('MESERO');
    juego15 = await juegoConPrecio('Juego del canje', 15);
    await valorDeLaMoneda(0.5);
});

// En todo el archivo, el saldo de cada cliente es la suma de su historial (puntos = SUM(movimientos))
afterEach(comprobarSaldos);

// Una orden abierta con un Cappuccino (18 Bs) y, si se pide, un préstamo de 15 Bs
async function ordenNueva({ conJuego = false, mesa = null, reserva_id } = {}) {
    mesa ??= await mesaLibre();
    const orden = (await mesero.post('/ordenes').send({ mesa_id: mesa.id, reserva_id })).body.orden;
    const cappuccino = await producto('Cappuccino');
    const p = await mesero
        .post('/ordenes-productos')
        .send({ orden_id: orden.id, producto_id: cappuccino.id, cantidad: 1 });
    expect(p.status).toBe(201);
    let juego = null;
    if (conJuego) {
        const j = await mesero.post('/ordenes-juegos').send({ orden_id: orden.id, juego_id: juego15.id, cantidad: 1 });
        expect(j.status).toBe(201);
        juego = j.body.id;
    }
    return { ...orden, cafes: p.body.id, juego };
}

// El admin le da monedas a un número con un ajuste
async function darMonedas(telefono, puntos) {
    const res = await admin.post('/puntos/ajustes').send({ clave: randomUUID(), telefono, puntos, motivo: 'Prueba' });
    expect(res.status).toBe(201);
}

const valorDeLaMoneda = (valor) => admin.put('/puntos/configuracion').send({ valor_bs: valor }).expect(200);
const canjear = (api, ordenId, datos = {}) =>
    api.post(`/ordenes/${ordenId}/canjes`).send({ clave: randomUUID(), comentario: MOTIVO, ...datos });
const quitar = (api, ordenId, descuentoId) => api.delete(`/ordenes/${ordenId}/descuento/${descuentoId}`);
const saldoDe = async (telefono) => (await Cliente.findOne({ where: { telefono } }))?.puntos ?? null;
const totalDe = async (ordenId) => Number((await Orden.findByPk(ordenId, { paranoid: false })).total);
const canjeDe = (descuentoId) =>
    OperacionPuntos.findOne({
        where: { tipo: 'CANJE', descuento_id: descuentoId },
        include: [{ model: MovimientoPuntos, as: 'movimientos' }]
    });
const devolucionesDe = (descuentoId) =>
    OperacionPuntos.findAll({ where: { tipo: 'REVERSION', descuento_id: descuentoId } });

async function cerrarElDia() {
    await sequelize.query('UPDATE jornada SET cerrada_en = now(), cerrada_por = abierta_por WHERE cerrada_en IS NULL');
}
async function reabrirElDia() {
    await sequelize.query(
        `UPDATE jornada SET cerrada_en = NULL, cerrada_por = NULL
         WHERE id = (SELECT id FROM jornada ORDER BY abierta_en DESC LIMIT 1)`
    );
}

describe('Control de descuentos (#252)', () => {
    test('conserva los Bs de cada descuento al mostrar la reserva, el juego y el canje', async () => {
        const telefono = '72520001';
        await darMonedas(telefono, 50);
        await Cliente.update({ nombre: 'Cliente del canje' }, { where: { telefono } });
        const titular = await Cliente.create({ nombre: 'Titular', telefono: '72520002' });
        const mesa = await mesaLibre();
        const hora = new Date(Date.now() + 15 * 60000).toISOString();
        const reserva = await mesero.post('/reservas').send({ mesa_id: mesa.id, cliente_id: titular.id, hora });
        expect(reserva.status).toBe(201);
        const orden = await ordenNueva({ conJuego: true, mesa, reserva_id: reserva.body.id });
        const item = { tipo: 'juego', id: orden.juego };
        const canje = await canjear(cajero, orden.id, { telefono, puntos: 10, item });
        expect(canje.status).toBe(201);
        const general = await cajero
            .post(`/ordenes/${orden.id}/descuento`)
            .send({ comentario: 'Prueba', porcentaje: 10 });
        expect(general.status).toBe(200);
        const { descuentos } = (await admin.get('/descuentos')).body;
        const juego = descuentos.find((d) => d.id === canje.body.descuento.id);
        const cuenta = descuentos.find((d) => d.id === general.body.descuento.id);
        // Regresión de #248: 18 + 15 - 5 deja 28 Bs para el 10 % general.
        expect([juego.descontado, cuenta.descontado]).toEqual([5, 2.8]);
        expect(juego.item).toEqual({ ...item, nombre: juego15.nombre });
        expect(juego.canje).toEqual({ telefono, nombre: 'Cliente del canje', monedas: 10 });
        expect(juego.orden.mesa).toEqual(juego.mesa);
        expect(juego.orden.reserva).toEqual({ id: reserva.body.id, hora, cliente: 'Titular' });
        expect(juego.hora).toMatch(/^\d{2}:\d{2}$/);
        expect(cuenta).toMatchObject({ item: null, canje: null });
    });

    test('solo con canje excluye el descuento del producto', async () => {
        const telefono = '72520003';
        await darMonedas(telefono, 50);
        const orden = await ordenNueva();
        const item = { tipo: 'producto', id: orden.cafes };
        await mesero.post(`/ordenes/${orden.id}/descuento`).send({ comentario: 'Prueba', monto: 3, item }).expect(200);
        await canjear(cajero, orden.id, { telefono, puntos: 10 }).expect(201);
        const lista = (await admin.get('/descuentos?con_canje=1')).body;
        expect(lista.descuentos.filter((d) => d.orden.id === orden.id)).toMatchObject([
            { descontado: 5, orden: { reserva: null }, canje: { telefono } }
        ]);
        expect(lista.descuentos.every((d) => d.canje)).toBe(true);
        expect(lista.totales.cantidad).toBe(lista.descuentos.length);
        const todos = (await admin.get('/descuentos')).body.descuentos;
        expect(todos.find((d) => d.orden.id === orden.id && !d.canje).item).toEqual({ ...item, nombre: 'Cappuccino' });
    });
});

describe('Canjear', () => {
    test('100 Dragomonedas, canje de 30 por 15 Bs: 201, saldo 70, motivo y CANJE con su descuento en el historial', async () => {
        await darMonedas('72490001', 100);
        const orden = await ordenNueva();
        const res = await canjear(cajero, orden.id, { telefono: '7249-0001', puntos: 30 });

        expect(res.status).toBe(201);
        expect(res.body.repetido).toBe(false);
        expect(res.body.canje).toMatchObject({ telefono: '72490001', puntos: 30, saldo: 70 });
        expect(res.body.total).toBe(3);
        expect(res.body.descuento).toMatchObject({ comentario: MOTIVO, contenedor_producto_id: null });
        expect(Number(res.body.descuento.monto)).toBe(15);
        expect(await saldoDe('72490001')).toBe(70);
        expect(await totalDe(orden.id)).toBe(3);

        const operacion = await canjeDe(res.body.descuento.id);
        expect(operacion).toMatchObject({ id: res.body.canje.operacion_id, tipo: 'CANJE', motivo: null });
        expect(operacion.movimientos).toHaveLength(1);
        expect(operacion.movimientos[0]).toMatchObject({ puntos: -30, saldo_resultante: 70, cobro_id: null });

        // El historial del administrador muestra el canje con su descuento y su orden
        const cliente = await Cliente.findOne({ where: { telefono: '72490001' } });
        const historial = await admin.get(`/puntos/clientes/${cliente.id}/movimientos`);
        expect(historial.status).toBe(200);
        expect(historial.body.movimientos[0]).toMatchObject({
            tipo: 'CANJE',
            puntos: -30,
            descuento_id: res.body.descuento.id,
            orden_id: orden.id,
            revertido: false
        });
    });

    test('canje de un ítem (D1): el descuento baja esa línea; con más monedas de las que hacen falta, 409 y no se toca el saldo', async () => {
        await darMonedas('72490002', 50);
        const orden = await ordenNueva({ conJuego: true });
        const item = { tipo: 'juego', id: orden.juego };

        const pasado = await canjear(mesero, orden.id, { telefono: '72490002', puntos: 32, item });
        expect(pasado.status).toBe(409);
        expect(pasado.body).toMatchObject({ codigo: 'MONEDAS_DE_MAS', maximo: 30, queda_bs: 15 });
        expect(await saldoDe('72490002')).toBe(50);

        const res = await canjear(mesero, orden.id, { telefono: '72490002', puntos: 30, item });
        expect(res.status).toBe(201);
        expect(res.body.descuento).toMatchObject({ contenedor_juego_id: orden.juego, porcentaje: 0, monto: '15.00' });
        expect(res.body.total).toBe(18);
        expect(await saldoDe('72490002')).toBe(20);
    });

    test('un número que no es cliente: 409 SALDO_INSUFICIENTE con saldo 0, sin crear el cliente ni el descuento', async () => {
        const orden = await ordenNueva();
        const res = await canjear(cajero, orden.id, { telefono: '72490003', puntos: 1 });
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({ codigo: 'SALDO_INSUFICIENTE', telefono: '72490003', saldo: 0 });
        expect(await Cliente.count({ where: { telefono: '72490003' }, paranoid: false })).toBe(0);
        expect(await totalDe(orden.id)).toBe(18);
    });

    test('más monedas que el saldo: 409 SALDO_INSUFICIENTE con el saldo, y no se guarda el descuento', async () => {
        await darMonedas('72490004', 10);
        const orden = await ordenNueva();
        const antes = await Descuento.count();
        const res = await canjear(cajero, orden.id, { telefono: '72490004', puntos: 11 });
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({ codigo: 'SALDO_INSUFICIENTE', saldo: 10 });
        expect(await Descuento.count()).toBe(antes);
        expect(await saldoDe('72490004')).toBe(10);
    });

    test('con el día cerrado: 409 DIA_CERRADO y no cambia nada', async () => {
        await darMonedas('72490005', 10);
        const orden = await ordenNueva();
        await cerrarElDia();
        try {
            const res = await canjear(cajero, orden.id, { telefono: '72490005', puntos: 5 });
            expect(res.status).toBe(409);
            expect(res.body.codigo).toBe('DIA_CERRADO');
        } finally {
            await reabrirElDia();
        }
        expect(await saldoDe('72490005')).toBe(10);
        expect(await totalDe(orden.id)).toBe(18);
    });

    test.each([
        ['sin clave', { clave: undefined }, 400, undefined],
        ['clave que no es UUID', { clave: 'abc' }, 400, undefined],
        ['número inválido', { telefono: '123' }, 400, 'NUMERO_INVALIDO'],
        ['0 monedas', { puntos: 0 }, 400, undefined],
        ['monedas con decimales', { puntos: 1.5 }, 400, undefined],
        ['sin motivo', { comentario: '' }, 400, undefined],
        ['con un monto (#382: lo calcula el servidor)', { monto: 1 }, 400, undefined],
        ['con un porcentaje', { porcentaje: 10 }, 400, undefined],
        ['ítem de otra orden', { item: { tipo: 'producto', id: 999999 } }, 400, 'ITEM_DE_OTRA_ORDEN']
    ])('%s: responde el error y no cambia nada', async (_nombre, cambio, status, codigo) => {
        await darMonedas('72490007', 5);
        const orden = await ordenNueva();
        const antes = await saldoDe('72490007');
        const res = await canjear(cajero, orden.id, { telefono: '72490007', puntos: 1, ...cambio });
        expect(res.status).toBe(status);
        if (codigo) expect(res.body.codigo).toBe(codigo);
        expect(await saldoDe('72490007')).toBe(antes);
        expect(await totalDe(orden.id)).toBe(18);
    });

    test('una orden que no existe: 404; una cobrada: 409', async () => {
        await darMonedas('72490008', 5);
        expect((await canjear(cajero, 999999, { telefono: '72490008', puntos: 1 })).status).toBe(404);
        const orden = await ordenNueva();
        expect((await cobrarEnEfectivo(cajero, orden.id)).status).toBe(201);
        expect((await canjear(cajero, orden.id, { telefono: '72490008', puntos: 1 })).status).toBe(409);
        expect(await saldoDe('72490008')).toBe(5);
    });
});

// #382 (ADR-018): con el valor de prueba, 20 Bs por moneda (⚠ P-43)
describe('El descuento es monedas × valor (#382)', () => {
    beforeAll(() => valorDeLaMoneda(20));
    afterAll(() => valorDeLaMoneda(0.5));

    test('una moneda en una cuenta de 33 Bs: descuenta 20.00 y quedan 13.00', async () => {
        await darMonedas('72490071', 3);
        const orden = await ordenNueva({ conJuego: true });
        const cuenta = (await cajero.get(`/ordenes/${orden.id}/cuenta`).expect(200)).body;
        expect(cuenta.dragomonedas).toEqual({ permitidas: true, valor_bs: 20, max_por_numero: expect.any(Number) });

        const res = await canjear(cajero, orden.id, { telefono: '72490071', puntos: 1 });
        expect(res.status).toBe(201);
        expect(res.body.descuento).toMatchObject({ monto: '20.00', porcentaje: 0 });
        expect(res.body.total).toBe(13);
        expect(await saldoDe('72490071')).toBe(2);
    });

    // #438: la ventana de «Dar Dragomonedas» muestra este máximo antes de que el servidor rechace una de más
    test('la cuenta y el cobro dicen el máximo por número de la configuración', async () => {
        const tope = (max_por_numero) => admin.put('/puntos/configuracion').send({ max_por_numero }).expect(200);
        const antes = (await admin.get('/puntos/configuracion').expect(200)).body.max_por_numero;
        try {
            await tope(3);
            const orden = await ordenNueva();
            const cuenta = (await cajero.get(`/ordenes/${orden.id}/cuenta`).expect(200)).body;
            expect(cuenta.dragomonedas.max_por_numero).toBe(3);

            const cobro = await cobrarEnEfectivo(cajero, orden.id);
            expect(cobro.status).toBe(201);
            expect(cobro.body.cuenta.dragomonedas.max_por_numero).toBe(3);
        } finally {
            await tope(antes);
        }
    });

    test('una moneda en un juego de 15 Bs: avisa que se pierden 5.00; confirmado, descuenta 15.00', async () => {
        await darMonedas('72490072', 1);
        const orden = await ordenNueva({ conJuego: true });
        const datos = {
            telefono: '72490072',
            puntos: 1,
            item: { tipo: 'juego', id: orden.juego },
            clave: randomUUID()
        };
        const aviso = await canjear(cajero, orden.id, datos);
        expect(aviso.status).toBe(409);
        expect(aviso.body).toMatchObject({ codigo: 'CANJE_CON_SOBRANTE', descuento_bs: 15, sobra_bs: 5 });
        expect(await saldoDe('72490072')).toBe(1);
        expect(await totalDe(orden.id)).toBe(33);

        const res = await canjear(cajero, orden.id, { ...datos, confirmar: true });
        expect(res.status).toBe(201);
        expect(res.body.descuento.monto).toBe('15.00');
        expect(res.body.total).toBe(18);
        expect(await saldoDe('72490072')).toBe(0);
    });

    test('dos monedas en una cuenta de 18 Bs: 409 MONEDAS_DE_MAS aunque se confirme; con una alcanza', async () => {
        await darMonedas('72490073', 2);
        const orden = await ordenNueva();
        const demas = await canjear(cajero, orden.id, { telefono: '72490073', puntos: 2, confirmar: true });
        expect(demas.status).toBe(409);
        expect(demas.body).toMatchObject({ codigo: 'MONEDAS_DE_MAS', maximo: 1, queda_bs: 18 });
        expect(await saldoDe('72490073')).toBe(2);

        const res = await canjear(cajero, orden.id, { telefono: '72490073', puntos: 1, confirmar: true });
        expect(res.status).toBe(201);
        expect(res.body.total).toBe(0);
        // La cuenta ya está en 0: otra moneda no descontaría nada
        const otra = await canjear(cajero, orden.id, { telefono: '72490073', puntos: 1, confirmar: true });
        expect(otra.body).toMatchObject({ codigo: 'MONEDAS_DE_MAS', maximo: 0 });
        expect(await saldoDe('72490073')).toBe(1);
    });

    test('con parte de la cuenta ya cobrada, el canje descuenta como máximo lo que falta', async () => {
        await darMonedas('72490074', 1);
        const orden = await ordenNueva({ conJuego: true });
        const pago = { juegos: [{ id: orden.juego, cantidad: 1 }], pagos: [{ tipo: 'EFECTIVO', monto: 15 }] };
        expect((await cajero.post(`/ordenes/${orden.id}/cobros`).send(pago)).status).toBe(201);

        const res = await canjear(cajero, orden.id, { telefono: '72490074', puntos: 1, confirmar: true });
        expect(res.status).toBe(201);
        expect(res.body.descuento.monto).toBe('18.00');
        const cuenta = (await cajero.get(`/ordenes/${orden.id}/cuenta`)).body;
        expect(cuenta).toMatchObject({ total: 15, pagado: 15, falta: 0 });
    });

    test('se suma a un porcentaje general: la moneda vale 20 Bs sobre lo que queda, no sobre el subtotal', async () => {
        await darMonedas('72490075', 2);
        const orden = await ordenNueva({ conJuego: true });
        await cajero.post(`/ordenes/${orden.id}/descuento`).send({ comentario: 'Diez', porcentaje: 10 }).expect(200);
        // 33 − 3.30 = 29.70; con una moneda, 9.70
        const res = await canjear(cajero, orden.id, { telefono: '72490075', puntos: 1 });
        expect(res.body.total).toBe(9.7);
    });

    test('un canje de un ítem que deja la cuenta por debajo de 0 pide confirmar (DESCUENTO_SUPERA_TOTAL)', async () => {
        await darMonedas('72490076', 1);
        const orden = await ordenNueva({ conJuego: true });
        await cajero.post(`/ordenes/${orden.id}/descuento`).send({ comentario: 'Casi todo', monto: 30 }).expect(200);
        const item = { tipo: 'juego', id: orden.juego };
        const aviso = await canjear(cajero, orden.id, { telefono: '72490076', puntos: 1, item });
        expect(aviso.status).toBe(409);
        expect(aviso.body).toMatchObject({ codigo: 'DESCUENTO_SUPERA_TOTAL', descuento_bs: 15, por_pagar: 3 });
        const res = await canjear(cajero, orden.id, { telefono: '72490076', puntos: 1, item, confirmar: true });
        expect(res.status).toBe(201);
        expect(res.body.total).toBe(0);
    });

    test('cambiar el valor no cambia un canje hecho ni su reintento; el siguiente usa el valor nuevo', async () => {
        await darMonedas('72490077', 5);
        const orden = await ordenNueva({ conJuego: true });
        const datos = { clave: randomUUID(), telefono: '72490077', puntos: 1 };
        const primero = await canjear(cajero, orden.id, datos);
        expect(primero.body.total).toBe(13);
        try {
            await valorDeLaMoneda(10);
            // El reintento devuelve lo que se hizo, con los 20 Bs de entonces
            const repetido = await canjear(cajero, orden.id, datos);
            expect(repetido.status).toBe(200);
            expect(repetido.body).toMatchObject({ repetido: true, total: 13 });
            expect(repetido.body.descuento.monto).toBe('20.00');

            const segundo = await canjear(cajero, orden.id, { telefono: '72490077', puntos: 1 });
            expect(segundo.body.descuento.monto).toBe('10.00');
            expect(segundo.body.total).toBe(3);
            // Recalcular la orden (un producto más) sigue usando los Bs guardados: 33 + 18 − 20 − 10
            const cappuccino = await producto('Cappuccino');
            await mesero
                .post('/ordenes-productos')
                .send({ orden_id: orden.id, producto_id: cappuccino.id, cantidad: 1 })
                .expect(201);
            expect(await totalDe(orden.id)).toBe(21);
        } finally {
            await valorDeLaMoneda(20);
        }
    });
});

describe('Se ve cuál descuento es un canje (#251)', () => {
    test('GET /descuentos y GET /cuenta traen `canje` en el canje y null en un descuento común', async () => {
        await darMonedas('72490003', 100);
        const orden = await ordenNueva({ conJuego: true });
        const canje = await canjear(cajero, orden.id, { telefono: '72490003', puntos: 30 });
        const comun = await cajero.post(`/ordenes/${orden.id}/descuento`).send({ monto: 2, comentario: 'Cumpleaños' });
        expect(canje.status).toBe(201);
        expect(comun.status).toBe(200);

        const lista = await cajero.get(`/ordenes/${orden.id}/descuentos`);
        expect(lista.status).toBe(200);
        const porId = Object.fromEntries(lista.body.map((d) => [d.id, d]));
        expect(porId[canje.body.descuento.id].canje).toEqual({ telefono: '72490003', puntos: 30 });
        expect(porId[comun.body.descuento.id].canje).toBeNull();
        expect(porId[canje.body.descuento.id].comentario).toBe(MOTIVO);

        const cuenta = await cajero.get(`/ordenes/${orden.id}/cuenta`);
        expect(cuenta.status).toBe(200);
        const enCuenta = Object.fromEntries(cuenta.body.lista_descuentos.map((d) => [d.id, d]));
        expect(enCuenta[canje.body.descuento.id].canje).toEqual({ telefono: '72490003', puntos: 30 });
        expect(enCuenta[comun.body.descuento.id].canje).toBeNull();

        // Quitado el canje, deja de salir
        expect((await quitar(cajero, orden.id, canje.body.descuento.id)).status).toBe(200);
        const despues = await cajero.get(`/ordenes/${orden.id}/descuentos`);
        expect(despues.body.map((d) => d.id)).toEqual([comun.body.descuento.id]);
    });
});

describe('Idempotencia (D6)', () => {
    test('un reintento con la misma clave responde 200 repetido, aunque después se cierre el día', async () => {
        await darMonedas('72490011', 20);
        const orden = await ordenNueva();
        const datos = { clave: randomUUID(), telefono: '72490011', puntos: 10 };
        const primero = await canjear(cajero, orden.id, datos);
        expect(primero.status).toBe(201);

        const otra = await canjear(cajero, orden.id, datos);
        expect(otra.status).toBe(200);
        expect(otra.body).toMatchObject({ repetido: true, canje: primero.body.canje, total: 13 });
        expect(otra.body.descuento.id).toBe(primero.body.descuento.id);

        await cerrarElDia();
        try {
            expect((await canjear(cajero, orden.id, datos)).status).toBe(200);
        } finally {
            await reabrirElDia();
        }
        expect(await saldoDe('72490011')).toBe(10);
        expect(await OperacionPuntos.count({ where: { tipo: 'CANJE', descuento_id: primero.body.descuento.id } })).toBe(
            1
        );
    });

    test('la misma clave con otro contenido, o en POST /descuento: 409 CLAVE_USADA', async () => {
        await darMonedas('72490012', 20);
        const orden = await ordenNueva();
        const clave = randomUUID();
        expect((await canjear(cajero, orden.id, { clave, telefono: '72490012', puntos: 10 })).status).toBe(201);

        const distinto = await canjear(cajero, orden.id, { clave, telefono: '72490012', puntos: 11 });
        expect(distinto.status).toBe(409);
        expect(distinto.body.codigo).toBe('CLAVE_USADA');
        const comoDescuento = await cajero
            .post(`/ordenes/${orden.id}/descuento`)
            .send({ clave, comentario: MOTIVO, monto: 5 });
        expect(comoDescuento.status).toBe(409);
        expect(comoDescuento.body.codigo).toBe('CLAVE_USADA');
        // Otro empleado con la misma clave tampoco es un reintento
        expect((await canjear(mesero, orden.id, { clave, telefono: '72490012', puntos: 10 })).status).toBe(409);
        expect(await saldoDe('72490012')).toBe(10);
    });

    test(`${PEDIDOS} reintentos con la misma clave que llegan juntos: un descuento y un movimiento`, async () => {
        await darMonedas('72490013', 50);
        const orden = await ordenNueva();
        const datos = { clave: randomUUID(), telefono: '72490013', puntos: 4 };
        const respuestas = await Promise.all(Array.from({ length: PEDIDOS }, () => canjear(cajero, orden.id, datos)));

        expect(respuestas.map((r) => r.status).sort()).toEqual([...Array(PEDIDOS - 1).fill(200), 201]);
        expect(await Descuento.count({ where: { clave: datos.clave } })).toBe(1);
        const descuento = await Descuento.findOne({ where: { clave: datos.clave } });
        expect(await OperacionPuntos.count({ where: { descuento_id: descuento.id } })).toBe(1);
        expect(await saldoDe('72490013')).toBe(46);
        expect(await totalDe(orden.id)).toBe(16);
    });
});

describe('Canjes a la vez del mismo número', () => {
    test('dos canjes de 30 con saldo 50, a la vez: uno 201, el otro 409 SALDO_INSUFICIENTE, saldo 20', async () => {
        await darMonedas('72490021', 50);
        const ordenes = [await ordenNueva(), await ordenNueva()];
        const respuestas = await Promise.all(
            ordenes.map((o, i) => canjear([cajero, mesero][i], o.id, { telefono: '72490021', puntos: 30 }))
        );
        expect(respuestas.map((r) => r.status).sort()).toEqual([201, 409]);
        expect(respuestas.find((r) => r.status === 409).body).toMatchObject({
            codigo: 'SALDO_INSUFICIENTE',
            saldo: 20
        });
        expect(await saldoDe('72490021')).toBe(20);
    });

    test(`${PEDIDOS} canjes de 30 en órdenes distintas con saldo 50: solo uno entra y el saldo nunca es negativo`, async () => {
        await darMonedas('72490022', 50);
        const ordenes = [];
        for (let i = 0; i < PEDIDOS; i++) ordenes.push(await ordenNueva());
        const respuestas = await Promise.all(
            ordenes.map((o, i) => canjear(i % 2 === 0 ? cajero : mesero, o.id, { telefono: '72490022', puntos: 30 }))
        );
        expect(respuestas.map((r) => r.status).sort()).toEqual([201, ...Array(PEDIDOS - 1).fill(409)]);
        expect(await saldoDe('72490022')).toBe(20);
        const totales = await Promise.all(ordenes.map((o) => totalDe(o.id)));
        expect(totales.filter((t) => t === 3)).toHaveLength(1);
        expect(totales.filter((t) => t === 18)).toHaveLength(PEDIDOS - 1);
    });

    test('canjear y quitar ese descuento a la vez: o quedan los dos o ninguno', async () => {
        await darMonedas('72490023', 30);
        const orden = await ordenNueva();
        const primero = await canjear(cajero, orden.id, { telefono: '72490023', puntos: 10 });
        expect(primero.status).toBe(201);
        const [quitado, otro] = await Promise.all([
            quitar(cajero, orden.id, primero.body.descuento.id),
            canjear(mesero, orden.id, { telefono: '72490023', puntos: 10 })
        ]);
        expect(quitado.status).toBe(200);
        expect(otro.status).toBe(201);
        expect(await saldoDe('72490023')).toBe(20);
        expect(await totalDe(orden.id)).toBe(13);
    });
});

describe('Lo canjeado vive con su descuento (D5)', () => {
    test('quitar el descuento devuelve las monedas con una REVERSION que apunta al canje', async () => {
        await darMonedas('72490031', 50);
        const orden = await ordenNueva();
        const res = await canjear(cajero, orden.id, { telefono: '72490031', puntos: 20 });
        expect(await saldoDe('72490031')).toBe(30);

        const quitado = await quitar(mesero, orden.id, res.body.descuento.id);
        expect(quitado.status).toBe(200);
        expect(await saldoDe('72490031')).toBe(50);
        expect(await totalDe(orden.id)).toBe(18);

        const canje = await canjeDe(res.body.descuento.id);
        const [devolucion] = await devolucionesDe(res.body.descuento.id);
        const movimientos = await MovimientoPuntos.findAll({ where: { operacion_id: devolucion.id } });
        expect(movimientos).toHaveLength(1);
        expect(movimientos[0]).toMatchObject({ puntos: 20, saldo_resultante: 50, revierte_a: canje.movimientos[0].id });
        // El historial del admin marca el canje como devuelto
        const cliente = await Cliente.findOne({ where: { telefono: '72490031' } });
        const { body } = await admin.get(`/puntos/clientes/${cliente.id}/movimientos`);
        expect(body.movimientos.find((m) => m.tipo === 'CANJE')).toMatchObject({ revertido: true, orden_id: orden.id });
    });

    test('borrar la orden devuelve las monedas de todos sus canjes en la misma operación', async () => {
        await darMonedas('72490032', 10);
        await darMonedas('72490033', 10);
        const orden = await ordenNueva();
        const a = await canjear(cajero, orden.id, { telefono: '72490032', puntos: 4 });
        const b = await canjear(cajero, orden.id, { telefono: '72490033', puntos: 6 });
        expect([a.status, b.status]).toEqual([201, 201]);

        const borrada = await cajero.delete(`/ordenes/${orden.id}`);
        expect(borrada.status).toBe(200);
        expect(await saldoDe('72490032')).toBe(10);
        expect(await saldoDe('72490033')).toBe(10);
        expect(await devolucionesDe(a.body.descuento.id)).toHaveLength(1);
        expect(await devolucionesDe(b.body.descuento.id)).toHaveLength(1);
    });

    test('si borrar la orden falla (cocina ya empezó), las monedas no vuelven', async () => {
        await darMonedas('72490034', 10);
        const orden = await ordenNueva();
        expect((await canjear(cajero, orden.id, { telefono: '72490034', puntos: 5 })).status).toBe(201);
        await sequelize.query(
            'UPDATE contenedor_producto SET cantidad_recibido = 0, cantidad_preparando = 1 WHERE id = :id',
            {
                replacements: { id: orden.cafes }
            }
        );
        expect((await cajero.delete(`/ordenes/${orden.id}`)).status).toBe(409);
        expect(await saldoDe('72490034')).toBe(5);
    });

    test('anular un cobro de la orden no devuelve lo canjeado (RN-22, valor de prueba)', async () => {
        await darMonedas('72490035', 10);
        const orden = await ordenNueva();
        const res = await canjear(cajero, orden.id, { telefono: '72490035', puntos: 10 });
        const cobro = await cobrarEnEfectivo(cajero, orden.id);
        expect(cobro.status).toBe(201);

        expect((await cajero.delete(`/ordenes/${orden.id}/cobros/${cobro.body.cobro.id}`)).status).toBe(200);
        expect(await saldoDe('72490035')).toBe(0);
        expect(await devolucionesDe(res.body.descuento.id)).toHaveLength(0);
        expect(await totalDe(orden.id)).toBe(13);
    });

    test('revertir un CANJE desde el historial del admin: 409 ES_CANJE', async () => {
        await darMonedas('72490036', 10);
        const orden = await ordenNueva();
        const res = await canjear(cajero, orden.id, { telefono: '72490036', puntos: 3 });
        const canje = await canjeDe(res.body.descuento.id);
        const revertir = await admin
            .post(`/puntos/movimientos/${canje.movimientos[0].id}/reversion`)
            .send({ clave: randomUUID(), motivo: 'Intento' });
        expect(revertir.status).toBe(409);
        expect(revertir.body).toMatchObject({ codigo: 'ES_CANJE', descuento_id: res.body.descuento.id });
        expect(await saldoDe('72490036')).toBe(7);
    });

    test('borrar un cliente con un canje en una orden abierta: 409 CLIENTE_CON_CANJE; con la orden cobrada, se borra', async () => {
        await darMonedas('72490037', 10);
        const orden = await ordenNueva();
        expect((await canjear(cajero, orden.id, { telefono: '72490037', puntos: 10 })).status).toBe(201);
        const cliente = await Cliente.findOne({ where: { telefono: '72490037' } });

        const res = await admin.delete(`/clientes/${cliente.id}`);
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('CLIENTE_CON_CANJE');

        expect((await cobrarEnEfectivo(cajero, orden.id)).status).toBe(201);
        expect((await admin.delete(`/clientes/${cliente.id}`)).status).toBe(200);
    });
});

describe('Permisos (D7)', () => {
    test('el cajero y el mesero canjean; cocina recibe 403', async () => {
        await darMonedas('72490041', 10);
        for (const api of [cajero, mesero]) {
            const orden = await ordenNueva();
            expect((await canjear(api, orden.id, { telefono: '72490041', puntos: 1 })).status).toBe(201);
        }
        const orden = await ordenNueva();
        const res = await canjear(cocina, orden.id, { telefono: '72490041', puntos: 1 });
        expect(res.status).toBe(403);
        expect(await saldoDe('72490041')).toBe(8);
    });

    test('la PWA del mesero no canjea, no quita un descuento con canje ni borra su orden; sí quita uno sin canje', async () => {
        await darMonedas('72490042', 10);
        const orden = await ordenNueva();

        const desdeLaPwa = await canjear(meseroPwa, orden.id, { telefono: '72490042', puntos: 1 });
        expect(desdeLaPwa.status).toBe(403);
        expect(desdeLaPwa.body).toMatchObject({ codigo: 'FUERA_DE_LA_APLICACION', permiso: 'puntos.canjear' });

        const res = await canjear(cajero, orden.id, { telefono: '72490042', puntos: 4 });
        const quitado = await quitar(meseroPwa, orden.id, res.body.descuento.id);
        expect(quitado.status).toBe(403);
        expect(quitado.body).toMatchObject({ codigo: 'CANJE_REQUIERE_PERMISO', permiso: 'puntos.canjear' });
        const borrada = await meseroPwa.delete(`/ordenes/${orden.id}`);
        expect(borrada.status).toBe(403);
        expect(borrada.body.codigo).toBe('CANJE_REQUIERE_PERMISO');
        expect(await saldoDe('72490042')).toBe(6);
        expect(await totalDe(orden.id)).toBe(16);

        const comun = await meseroPwa.post(`/ordenes/${orden.id}/descuento`).send({ comentario: 'Cortesía', monto: 1 });
        expect(comun.status).toBe(200);
        expect((await quitar(meseroPwa, orden.id, comun.body.descuento.id)).status).toBe(200);
    });
});

describe('Modo entrada (D12, ⚠ P-45)', () => {
    afterEach(async () => {
        expect((await admin.put('/puntos/configuracion').send({ canje_modo_entrada: false })).status).toBe(200);
        expect((await admin.put('/configuracion/cobro').send({ modo_cobro_juegos: 'TAMANO' })).status).toBe(200);
    });

    test('con el interruptor apagado, 409 CANJE_EN_MODO_ENTRADA; prendido, 201', async () => {
        await darMonedas('72490051', 10);
        expect((await admin.put('/configuracion/cobro').send({ modo_cobro_juegos: 'ENTRADA' })).status).toBe(200);
        const orden = await ordenNueva();
        expect((await mesero.put(`/ordenes/${orden.id}/entrada`).send({ personas: 2 })).status).toBe(200);

        const apagado = await canjear(cajero, orden.id, { telefono: '72490051', puntos: 5 });
        expect(apagado.status).toBe(409);
        expect(apagado.body.codigo).toBe('CANJE_EN_MODO_ENTRADA');
        expect(await saldoDe('72490051')).toBe(10);

        const prender = await admin.put('/puntos/configuracion').send({ canje_modo_entrada: true });
        expect(prender.status).toBe(200);
        expect(prender.body.canje_modo_entrada).toBe(true);
        const prendido = await canjear(cajero, orden.id, { telefono: '72490051', puntos: 5 });
        expect(prendido.status).toBe(201);
        expect(await saldoDe('72490051')).toBe(5);
    });

    test('al cobrar una orden con entrada tampoco se dan Dragomonedas: 409 ORDEN_EN_MODO_ENTRADA; prendido, 201 (#382)', async () => {
        expect((await admin.put('/configuracion/cobro').send({ modo_cobro_juegos: 'ENTRADA' })).status).toBe(200);
        const orden = await ordenNueva();
        expect((await mesero.put(`/ordenes/${orden.id}/entrada`).send({ personas: 2 })).status).toBe(200);
        const cobro = await cobrarEnEfectivo(cajero, orden.id);
        expect(cobro.status).toBe(201);
        // La pantalla de cobro no ofrece darlas
        expect(cobro.body.cuenta.dragomonedas.permitidas).toBe(false);

        const asignar = () =>
            cajero.post('/puntos/asignaciones').send({
                clave: randomUUID(),
                cobro_id: cobro.body.cobro.id,
                lineas: [{ telefono: '72490052', puntos: 1 }]
            });
        const apagado = await asignar();
        expect(apagado.status).toBe(409);
        expect(apagado.body.codigo).toBe('ORDEN_EN_MODO_ENTRADA');
        expect(await saldoDe('72490052')).toBeNull();

        expect((await admin.put('/puntos/configuracion').send({ canje_modo_entrada: true })).status).toBe(200);
        expect((await asignar()).status).toBe(201);
        expect(await saldoDe('72490052')).toBe(1);
    });

    test('el interruptor no se cambia por PUT /configuracion, aunque lo mande el admin', async () => {
        const res = await admin
            .put('/configuracion')
            .send({ configuraciones: [{ clave: 'puntos_canje_modo_entrada', valor: 1 }] });
        expect(res.status).toBe(400);
        expect((await admin.get('/puntos/configuracion')).body.canje_modo_entrada).toBe(false);
    });
});

describe('Control de operaciones del administrador', () => {
    test('filtra por el tipo CANJE y cada canje trae su descuento y su orden', async () => {
        await darMonedas('72490061', 10);
        const orden = await ordenNueva();
        const res = await canjear(cajero, orden.id, { telefono: '72490061', puntos: 2 });

        const lista = await admin.get('/puntos/operaciones?tipo=CANJE');
        expect(lista.status).toBe(200);
        expect(lista.body.operaciones.length).toBeGreaterThan(0);
        expect(lista.body.operaciones.every((o) => o.tipo === 'CANJE')).toBe(true);
        expect(lista.body.operaciones.find((o) => o.descuento_id === res.body.descuento.id)).toMatchObject({
            orden_id: orden.id,
            lineas: [{ telefono: '72490061', puntos: -2 }]
        });
    });
});
