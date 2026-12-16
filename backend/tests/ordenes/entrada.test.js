'use strict';

// Entrada por persona en la orden (#231, RF-70, RN-24, ADR-014). Un caso por criterio de aceptación
// de la issue, con los montos exactos. La entrada es una línea de contenedor_juego con
// tipo = 'ENTRADA' y sin juego (D1); la orden copia el modo y el precio al abrirse (D5); las personas
// se cargan con el total (D6); y la orden cambia de modo solo sin juegos cargados (D7).
const { comoRol } = require('../soporte/api');
const { juego, producto, mesaLibre, fecharOrden } = require('../soporte/datos');
const { ContenedorJuego, Orden, sequelize } = require('../../src/models');
const { resumenDeCobros } = require('../../src/services/cobrosService');
const { inicioDelDia, finDelDia } = require('../../src/utils/fechas');

let admin;
let mesero;
let cajero;
let cocina;

beforeAll(async () => {
    admin = await comoRol('ADMIN');
    mesero = await comoRol('MESERO');
    cajero = await comoRol('CAJERO');
    cocina = await comoRol('COCINA');
});

// El local en modo entrada a 10 Bs, salvo que la prueba diga otra cosa
beforeEach(async () => {
    await configurarLocal('ENTRADA', 10);
});

async function configurarLocal(modo, precio) {
    const res = await admin.put('/configuracion/cobro').send({ modo_cobro_juegos: modo, precio_entrada: precio });
    expect(res.status).toBe(200);
}

async function abrirOrden(api = mesero) {
    const mesa = await mesaLibre();
    const res = await api.post('/ordenes').send({ mesa_id: mesa.id });
    expect(res.status).toBe(201);
    return res.body.orden;
}

const cargar = (ordenId, personas, api = mesero) => api.put(`/ordenes/${ordenId}/entrada`).send({ personas });
const cambiarModo = (ordenId, modo, api = mesero) => api.put(`/ordenes/${ordenId}/modo-juegos`).send({ modo });
const prestar = (ordenId, juegoId) =>
    mesero.post('/ordenes-juegos').send({ orden_id: ordenId, juego_id: juegoId, cantidad: 1 });
const totalDe = async (ordenId) => Number((await Orden.findByPk(ordenId)).total);
const entradasDe = (ordenId) => ContenedorJuego.findAll({ where: { orden_id: ordenId, tipo: 'ENTRADA' } });

async function cerrarElDia() {
    await sequelize.query('UPDATE jornada SET cerrada_en = now(), cerrada_por = abierta_por WHERE cerrada_en IS NULL');
}
async function reabrirElDia() {
    await sequelize.query(
        `UPDATE jornada SET cerrada_en = NULL, cerrada_por = NULL
         WHERE id = (SELECT id FROM jornada ORDER BY abierta_en DESC LIMIT 1)`
    );
}

describe('Al abrir, la orden copia el modo y el precio de la entrada (D5)', () => {
    test('con el local en modo entrada a 10 Bs: ENTRADA y 10.00', async () => {
        const orden = await abrirOrden();
        expect(orden.modo_juegos).toBe('ENTRADA');
        expect(orden.precio_entrada).toBe('10.00');
        // GET /ordenes/:id también lo devuelve, para el POS (#233)
        const res = await mesero.get(`/ordenes/${orden.id}`);
        expect(res.body).toMatchObject({ modo_juegos: 'ENTRADA', precio_entrada: '10.00' });
    });

    test('con el local por tamaño: TAMANO y NULL', async () => {
        await configurarLocal('TAMANO', 10);
        const orden = await abrirOrden();
        expect(orden.modo_juegos).toBe('TAMANO');
        expect(orden.precio_entrada).toBeNull();
    });

    test('si el admin sube la entrada a 12 Bs, la orden abierta sigue a 10.00 y una nueva cobra 12.00', async () => {
        const vieja = await abrirOrden();
        await configurarLocal('ENTRADA', 12);
        const nueva = await abrirOrden();
        expect(nueva.precio_entrada).toBe('12.00');

        expect((await cargar(vieja.id, 4)).body.total).toBe(40);
        expect((await cargar(nueva.id, 4)).body.total).toBe(48);
        expect(Number((await entradasDe(vieja.id))[0].precio_unitario)).toBe(10);
        expect(Number((await entradasDe(nueva.id))[0].precio_unitario)).toBe(12);
    });

    test('si el admin pasa el local a tamaño, la orden abierta en entrada sigue en entrada', async () => {
        const orden = await abrirOrden();
        await configurarLocal('TAMANO', 10);
        const res = await cargar(orden.id, 2);
        expect(res.status).toBe(200);
        expect(res.body.total).toBe(20);
    });
});

describe('PUT /ordenes/:id/entrada { personas } (D6)', () => {
    test('4 personas: una sola línea "Entrada" de 4 unidades a 10.00 y total 40.00; repetir deja 4, no 8', async () => {
        const orden = await abrirOrden();
        const res = await cargar(orden.id, 4);
        expect(res.status).toBe(200);
        expect(res.body.total).toBe(40);
        expect(res.body.entrada).toMatchObject({
            orden_id: orden.id,
            tipo: 'ENTRADA',
            juego_id: null,
            cantidad: 4,
            precio_unitario: '10.00'
        });

        const otraVez = await cargar(orden.id, 4);
        expect(otraVez.status).toBe(200);
        expect(otraVez.body.total).toBe(40);
        expect(otraVez.body.entrada.id).toBe(res.body.entrada.id);

        const lineas = await ContenedorJuego.findAll({ where: { orden_id: orden.id } });
        expect(lineas).toHaveLength(1);
        expect(lineas[0].cantidad).toBe(4);
        expect(await totalDe(orden.id)).toBe(40);
    });

    test('subir y bajar personas cambia la misma línea', async () => {
        const orden = await abrirOrden();
        const { id } = (await cargar(orden.id, 2)).body.entrada;
        expect((await cargar(orden.id, 5)).body).toMatchObject({ total: 50, entrada: { id, cantidad: 5 } });
        expect((await cargar(orden.id, 3)).body).toMatchObject({ total: 30, entrada: { id, cantidad: 3 } });
    });

    test('la entrada suma con los productos de la orden', async () => {
        const orden = await abrirOrden();
        const cappuccino = await producto('Cappuccino'); // 18.00
        await mesero.post('/ordenes-productos').send({ orden_id: orden.id, producto_id: cappuccino.id, cantidad: 1 });
        expect((await cargar(orden.id, 2)).body.total).toBe(38);
    });

    test('el listado de juegos de la orden trae la entrada con tipo ENTRADA y sin juego', async () => {
        const orden = await abrirOrden();
        await cargar(orden.id, 3);
        const res = await mesero.get('/ordenes-juegos').query({ orden_id: orden.id });
        expect(res.status).toBe(200);
        expect(res.body).toHaveLength(1);
        expect(res.body[0]).toMatchObject({ tipo: 'ENTRADA', juego_id: null, Juego: null, cantidad: 3 });
    });

    test('0 personas quita la línea (total 0); sin línea, 0 no hace nada', async () => {
        const orden = await abrirOrden();
        await cargar(orden.id, 4);
        const res = await cargar(orden.id, 0);
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ entrada: null, total: 0 });
        expect(await entradasDe(orden.id)).toHaveLength(0);

        const otraVez = await cargar(orden.id, 0);
        expect(otraVez.status).toBe(200);
        expect(otraVez.body).toEqual({ entrada: null, total: 0 });
    });

    test('quitar la entrada después de quitarla y volver a cargarla crea una línea nueva (el índice cuenta solo las vivas)', async () => {
        const orden = await abrirOrden();
        const primera = (await cargar(orden.id, 2)).body.entrada.id;
        await cargar(orden.id, 0);
        const segunda = (await cargar(orden.id, 1)).body.entrada.id;
        expect(segunda).not.toBe(primera);
        expect(await totalDe(orden.id)).toBe(10);
    });

    test('0 personas con un descuento y sin otros ítems: 409 ORDEN_CON_DESCUENTOS (regla de #44)', async () => {
        const orden = await abrirOrden();
        await cargar(orden.id, 2);
        await cajero.post(`/ordenes/${orden.id}/descuento`).send({ porcentaje: 10, comentario: 'Cumpleaños' });
        const res = await cargar(orden.id, 0);
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('ORDEN_CON_DESCUENTOS');
        expect(await entradasDe(orden.id)).toHaveLength(1);
    });

    test('bajar por debajo de las entradas pagadas en la cuenta por ítems: 409 ITEM_PAGADO', async () => {
        const orden = await abrirOrden();
        const { id } = (await cargar(orden.id, 4)).body.entrada;
        const cobro = await cajero
            .post(`/ordenes/${orden.id}/cobros`)
            .send({ juegos: [{ id, cantidad: 2 }], pagos: [{ tipo: 'EFECTIVO', monto: 20 }] });
        expect(cobro.status).toBe(201);

        for (const personas of [1, 0]) {
            const res = await cargar(orden.id, personas);
            expect(res.status).toBe(409);
            expect(res.body.codigo).toBe('ITEM_PAGADO');
        }
        expect((await entradasDe(orden.id))[0].cantidad).toBe(4);

        // Hasta lo pagado, sí
        const res = await cargar(orden.id, 2);
        expect(res.status).toBe(200);
        expect(res.body.total).toBe(20);
    });

    test.each([[-1], [2.5], ['4'], [null], [1000]])('personas = %p: 400', async (personas) => {
        const orden = await abrirOrden();
        const res = await cargar(orden.id, personas);
        expect(res.status).toBe(400);
    });

    test('sin personas en el cuerpo: 400', async () => {
        const orden = await abrirOrden();
        expect((await mesero.put(`/ordenes/${orden.id}/entrada`).send({})).status).toBe(400);
    });

    test('una orden que no existe: 404', async () => {
        expect((await cargar(999999, 2)).status).toBe(404);
    });

    test('con ordenes.tomar: el cajero también carga personas; cocina no (403)', async () => {
        const orden = await abrirOrden();
        expect((await cargar(orden.id, 2, cajero)).status).toBe(200);
        expect((await cargar(orden.id, 3, cocina)).status).toBe(403);
    });
});

describe('Préstamos y entrada no se mezclan (RN-24)', () => {
    test('POST /ordenes-juegos en una orden en modo entrada: 409 ORDEN_EN_MODO_ENTRADA y no se guarda nada', async () => {
        const orden = await abrirOrden();
        const catan = await juego('Catan');
        const res = await prestar(orden.id, catan.id);
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('ORDEN_EN_MODO_ENTRADA');
        expect(await ContenedorJuego.count({ where: { orden_id: orden.id } })).toBe(0);
    });

    test('PUT /ordenes/:id/entrada en una orden por tamaño: 409 ORDEN_POR_TAMANO', async () => {
        await configurarLocal('TAMANO', 10);
        const orden = await abrirOrden();
        const res = await cargar(orden.id, 4);
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('ORDEN_POR_TAMANO');
    });
});

describe('PUT /ordenes/:id/modo-juegos { modo } (D7)', () => {
    test('una orden en entrada sin líneas pasa a TAMANO, presta juegos, y vuelve a ENTRADA al quitarlos', async () => {
        const orden = await abrirOrden();
        const res = await cambiarModo(orden.id, 'TAMANO');
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ id: orden.id, modo_juegos: 'TAMANO', precio_entrada: '10.00' });

        const catan = await juego('Catan'); // Grande, 25 Bs
        const prestamo = await prestar(orden.id, catan.id);
        expect(prestamo.status).toBe(201);
        expect(await totalDe(orden.id)).toBe(25);

        // Con el juego cargado no vuelve
        const conJuego = await cambiarModo(orden.id, 'ENTRADA');
        expect(conJuego.status).toBe(409);
        expect(conJuego.body.codigo).toBe('ORDEN_CON_JUEGOS');

        expect((await mesero.delete(`/ordenes-juegos/${prestamo.body.id}`)).status).toBe(200);
        const vuelve = await cambiarModo(orden.id, 'ENTRADA');
        expect(vuelve.status).toBe(200);
        // Vuelve con el precio con que empezó, aunque el local lo haya cambiado
        expect(vuelve.body.precio_entrada).toBe('10.00');
        expect((await cargar(orden.id, 2)).body.total).toBe(20);
    });

    test('con entradas cargadas no pasa a TAMANO: 409 ORDEN_CON_JUEGOS', async () => {
        const orden = await abrirOrden();
        await cargar(orden.id, 2);
        const res = await cambiarModo(orden.id, 'TAMANO');
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('ORDEN_CON_JUEGOS');
        expect((await Orden.findByPk(orden.id)).modo_juegos).toBe('ENTRADA');
    });

    test('con productos sí cambia: la regla es solo sobre juegos y entradas', async () => {
        const orden = await abrirOrden();
        const cappuccino = await producto('Cappuccino');
        await mesero.post('/ordenes-productos').send({ orden_id: orden.id, producto_id: cappuccino.id, cantidad: 1 });
        expect((await cambiarModo(orden.id, 'TAMANO')).status).toBe(200);
    });

    test('una orden que empezó por tamaño no pasa a ENTRADA: 409 ORDEN_EMPEZO_POR_TAMANO', async () => {
        await configurarLocal('TAMANO', 10);
        const orden = await abrirOrden();
        await configurarLocal('ENTRADA', 10); // aunque el local ya esté en entrada
        const res = await cambiarModo(orden.id, 'ENTRADA');
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('ORDEN_EMPEZO_POR_TAMANO');
        expect((await Orden.findByPk(orden.id)).modo_juegos).toBe('TAMANO');
    });

    test('pedir el modo que ya tiene no cambia nada (200), aunque tenga líneas', async () => {
        const orden = await abrirOrden();
        await cargar(orden.id, 2);
        const res = await cambiarModo(orden.id, 'ENTRADA');
        expect(res.status).toBe(200);
        expect(res.body.modo_juegos).toBe('ENTRADA');
    });

    test.each([['POR_JUEGO'], [''], [undefined]])('modo = %p: 400', async (modo) => {
        const orden = await abrirOrden();
        expect((await cambiarModo(orden.id, modo)).status).toBe(400);
    });

    test('cocina no puede cambiar el modo (403)', async () => {
        const orden = await abrirOrden();
        expect((await cambiarModo(orden.id, 'TAMANO', cocina)).status).toBe(403);
    });

    test('mover la orden a otra mesa conserva su modo y su precio (RF-55)', async () => {
        const orden = await abrirOrden();
        await cargar(orden.id, 2);
        const destino = await mesaLibre();
        expect((await mesero.post(`/ordenes/${orden.id}/mover`).send({ mesa_id: destino.id })).status).toBe(200);
        expect(await Orden.findByPk(orden.id)).toMatchObject({ modo_juegos: 'ENTRADA', precio_entrada: '10.00' });
        expect(await totalDe(orden.id)).toBe(20);
    });
});

describe('Descuentos y cuenta por ítems', () => {
    test('"Entrada × 4" con un descuento del 10 %: total 36.00 y en la cuenta por ítems cada entrada vale 9.00', async () => {
        const orden = await abrirOrden();
        const { id } = (await cargar(orden.id, 4)).body.entrada;
        const desc = await cajero.post(`/ordenes/${orden.id}/descuento`).send({ porcentaje: 10, comentario: 'Promo' });
        expect(desc.status).toBe(200);
        expect(await totalDe(orden.id)).toBe(36);

        const cuenta = await cajero.get(`/ordenes/${orden.id}/cuenta`);
        expect(cuenta.status).toBe(200);
        expect(cuenta.body).toMatchObject({ subtotal: 40, descuentos: 4, total: 36, falta: 36 });
        expect(cuenta.body.juegos).toEqual([
            { id, nombre: 'Entrada', tipo: 'ENTRADA', precio_unitario: 10, cantidad: 4, pagadas: 0, pendientes: 4 }
        ]);

        // Una persona paga su entrada: 9.00 (el 10 % repartido en proporción, P-02)
        const una = await cajero.get(`/ordenes/${orden.id}/cuenta`).query({ juegos: `${id}:1` });
        expect(una.body.seleccion.a_cobrar).toBe(9);
        const cobro = await cajero
            .post(`/ordenes/${orden.id}/cobros`)
            .send({ juegos: [{ id, cantidad: 1 }], pagos: [{ tipo: 'EFECTIVO', monto: 9 }] });
        expect(cobro.status).toBe(201);

        // Las otras tres: 27.00, y la orden queda cobrada
        const resto = await cajero
            .post(`/ordenes/${orden.id}/cobros`)
            .send({ juegos: [{ id, cantidad: 3 }], pagos: [{ tipo: 'QR', monto: 27 }] });
        expect(resto.status).toBe(201);
        expect((await Orden.findByPk(orden.id)).finalizado).toBe(true);
    });

    test('un préstamo en la cuenta sigue con el nombre del juego y tipo PRESTAMO', async () => {
        await configurarLocal('TAMANO', 10);
        const orden = await abrirOrden();
        const catan = await juego('Catan');
        await prestar(orden.id, catan.id);
        const cuenta = await cajero.get(`/ordenes/${orden.id}/cuenta`);
        expect(cuenta.body.juegos[0]).toMatchObject({ nombre: 'Catan', tipo: 'PRESTAMO', precio_unitario: 25 });
    });
});

describe('Día cerrado y orden cobrada: 409', () => {
    test('con el día cerrado: 409 DIA_CERRADO en las dos rutas y no cambia nada', async () => {
        const orden = await abrirOrden();
        await cargar(orden.id, 2);
        await cerrarElDia();
        try {
            const entrada = await cargar(orden.id, 3);
            expect(entrada.status).toBe(409);
            expect(entrada.body.codigo).toBe('DIA_CERRADO');
            const modo = await cambiarModo(orden.id, 'TAMANO');
            expect(modo.status).toBe(409);
            expect(modo.body.codigo).toBe('DIA_CERRADO');
        } finally {
            await reabrirElDia();
        }
        expect((await entradasDe(orden.id))[0].cantidad).toBe(2);
    });

    test('con la orden cobrada: 409 en las dos rutas', async () => {
        const orden = await abrirOrden();
        await cargar(orden.id, 2);
        const cobro = await cajero
            .post(`/ordenes/${orden.id}/cobros`)
            .send({ pagos: [{ tipo: 'EFECTIVO', monto: 20 }] });
        expect(cobro.status).toBe(201);
        expect((await cargar(orden.id, 3)).status).toBe(409);
        expect((await cambiarModo(orden.id, 'TAMANO')).status).toBe(409);
    });
});

describe('Panel y cierre del día', () => {
    const dia = '2026-05-20';
    const mediodia = `${dia}T12:00:00-04:00`;
    let datos;

    beforeAll(async () => {
        await configurarLocal('ENTRADA', 10);
        // Orden con entrada × 4 y un 10 % de descuento: 36.00
        const conEntrada = await abrirOrden();
        await cargar(conEntrada.id, 4);
        await cajero.post(`/ordenes/${conEntrada.id}/descuento`).send({ porcentaje: 10, comentario: 'Promo' });
        await cajero.post(`/ordenes/${conEntrada.id}/cobros`).send({ pagos: [{ tipo: 'EFECTIVO', monto: 36 }] });
        // Orden por tamaño con Catan (25.00) y un cappuccino (18.00): 43.00
        await configurarLocal('TAMANO', 10);
        const conPrestamo = await abrirOrden();
        await prestar(conPrestamo.id, (await juego('Catan')).id);
        const cappuccino = await producto('Cappuccino');
        await mesero
            .post('/ordenes-productos')
            .send({ orden_id: conPrestamo.id, producto_id: cappuccino.id, cantidad: 1 });
        await cajero.post(`/ordenes/${conPrestamo.id}/cobros`).send({ pagos: [{ tipo: 'QR', monto: 43 }] });

        await fecharOrden(conEntrada.id, mediodia);
        await fecharOrden(conPrestamo.id, mediodia);
        const res = await admin.get('/reportes/dashboard').query({ inicio: dia, fin: dia });
        expect(res.status).toBe(200);
        datos = res.body;
    });

    test('los ingresos de juegos incluyen las entradas (36.00 + 25.00)', () => {
        expect(datos.totales.ingresos).toBe(79);
        expect(datos.distribucion).toEqual({ comida: 18, juegos: 61 });
    });

    test('entradas: { personas: 4, monto: 36 } (lo cobrado por ellas, con el descuento)', () => {
        expect(datos.entradas).toEqual({ personas: 4, monto: 36 });
    });

    test('el ranking de juegos no muestra las entradas', () => {
        expect(datos.rankings.juegos).toEqual([['Catan', 1]]);
    });

    test('el resumen del cierre del día incluye las entradas: el descuento de 4.00 sale de su valor', async () => {
        const resumen = await resumenDeCobros(inicioDelDia(dia), finDelDia(dia));
        expect(resumen).toEqual({
            ordenes: 2,
            ingresos: 79,
            efectivo: 36,
            qr: 43,
            descuentos: { cantidad: 1, monto: 4 },
            redondeo: 0
        });
    });
});

describe('Concurrencia: pedidos a la vez sobre la misma orden', () => {
    // Más que el pool por defecto de Sequelize (max: 5), como en tests/ordenes/concurrencia.test.js
    const PEDIDOS = 8;

    test('8 PUT con 5 personas a la vez dejan una sola línea de 5 (no 40) y total 50.00', async () => {
        const orden = await abrirOrden();
        const respuestas = await Promise.all(
            Array.from({ length: PEDIDOS }, (_, i) => cargar(orden.id, 5, i % 2 === 0 ? mesero : cajero))
        );
        expect(respuestas.map((r) => r.status)).toEqual(Array(PEDIDOS).fill(200));
        const lineas = await entradasDe(orden.id);
        expect(lineas).toHaveLength(1);
        expect(lineas[0].cantidad).toBe(5);
        expect(await totalDe(orden.id)).toBe(50);
    });

    test('8 PUT con números distintos quedan en fila: una línea con uno de esos números, nunca la suma', async () => {
        const orden = await abrirOrden();
        const respuestas = await Promise.all(
            Array.from({ length: PEDIDOS }, (_, i) => cargar(orden.id, i + 1, i % 2 === 0 ? mesero : cajero))
        );
        expect(respuestas.map((r) => r.status)).toEqual(Array(PEDIDOS).fill(200));
        const lineas = await entradasDe(orden.id);
        expect(lineas).toHaveLength(1);
        expect(lineas[0].cantidad).toBeGreaterThanOrEqual(1);
        expect(lineas[0].cantidad).toBeLessThanOrEqual(PEDIDOS);
        expect(await totalDe(orden.id)).toBe(lineas[0].cantidad * 10);
    });

    test('cargar personas y pasar a TAMANO a la vez: o queda la entrada en ENTRADA, o el modo TAMANO sin entrada', async () => {
        for (let i = 0; i < 4; i++) {
            const orden = await abrirOrden();
            const [entrada, modo] = await Promise.all([cargar(orden.id, 3), cambiarModo(orden.id, 'TAMANO')]);
            const final = await Orden.findByPk(orden.id);
            const lineas = await entradasDe(orden.id);
            if (final.modo_juegos === 'ENTRADA') {
                expect(entrada.status).toBe(200);
                expect(modo.status).toBe(409);
                expect(lineas).toHaveLength(1);
            } else {
                expect(modo.status).toBe(200);
                expect(entrada.status).toBe(409);
                expect(lineas).toHaveLength(0);
            }
        }
    });
});
