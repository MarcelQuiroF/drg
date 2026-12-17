'use strict';

// PUT /ordenes-juegos/:id (#42): cambiar la cantidad o el comentario de un juego de la orden. Antes la
// ruta no existía y el "−" y el comentario de un juego en el POS respondían 404.
// Reglas: solo `cantidad` y `comentario`; la cantidad solo baja (para otra copia se presta otra vez, al
// precio de hoy); no por debajo de lo pagado (#36) ni de su descuento propio (#248); la entrada por
// persona va por PUT /ordenes/:id/entrada (#231); con el día abierto (#34) y la orden abierta.
const { comoRol, cobrarEnEfectivo } = require('../soporte/api');
const { juegoConPrecio, producto, mesaLibre } = require('../soporte/datos');
const { repetirCarrera } = require('../soporte/carreras');
const { ContenedorJuego, Orden, sequelize } = require('../../src/models');

let mesero;
let cajero;
let admin;
let juego15; // préstamo de 15 Bs

beforeAll(async () => {
    mesero = await comoRol('MESERO');
    cajero = await comoRol('CAJERO');
    admin = await comoRol('ADMIN');
    juego15 = await juegoConPrecio('Juego de 15 Bs (#42)', 15);
});

async function abrirOrden() {
    const res = await mesero.post('/ordenes').send({ mesa_id: (await mesaLibre()).id });
    expect(res.status).toBe(201);
    return res.body.orden;
}

async function prestar(ordenId, cantidad, comentario) {
    const res = await mesero
        .post('/ordenes-juegos')
        .send({ orden_id: ordenId, juego_id: juego15.id, cantidad, comentario });
    expect(res.status).toBe(201);
    return res.body;
}

// Una orden con un préstamo de `cantidad` copias del juego de 15 Bs
async function ordenConJuego(cantidad = 3, comentario) {
    const orden = await abrirOrden();
    const linea = await prestar(orden.id, cantidad, comentario);
    return { orden, linea };
}

const cambiar = (lineaId, cuerpo, api = mesero) => api.put(`/ordenes-juegos/${lineaId}`).send(cuerpo);
const totalDe = async (ordenId) => Number((await Orden.findByPk(ordenId)).total);
const lineaDe = (id) => ContenedorJuego.findByPk(id);

describe('Bajar la cantidad', () => {
    test('de 3 a 1: responde la línea y el total pasa de 45 a 15', async () => {
        const { orden, linea } = await ordenConJuego(3);
        expect(await totalDe(orden.id)).toBe(45);

        const res = await cambiar(linea.id, { cantidad: 1 });
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ id: linea.id, cantidad: 1, precio_unitario: '15.00' });
        expect(res.body.Juego.nombre).toBe('Juego de 15 Bs (#42)');
        expect(await totalDe(orden.id)).toBe(15);
        // GET /ordenes/:id (lo que lee el POS) da el mismo total
        expect(Number((await mesero.get(`/ordenes/${orden.id}`)).body.total)).toBe(15);
    });

    test('la misma cantidad que ya tiene: 200 y no cambia nada (un reintento no hace daño)', async () => {
        const { orden, linea } = await ordenConJuego(2);
        expect((await cambiar(linea.id, { cantidad: 2 })).status).toBe(200);
        expect((await lineaDe(linea.id)).cantidad).toBe(2);
        expect(await totalDe(orden.id)).toBe(30);
    });

    test('se ignoran los demás campos: el precio cobrado, el juego, la orden y el tipo no cambian (#22)', async () => {
        const { orden, linea } = await ordenConJuego(2);
        const otraOrden = await abrirOrden();
        const res = await cambiar(linea.id, {
            cantidad: 1,
            precio_unitario: 0,
            juego_id: 999999,
            orden_id: otraOrden.id,
            tipo: 'ENTRADA',
            hora_fin: '23:59:00'
        });
        expect(res.status).toBe(200);
        const guardada = await lineaDe(linea.id);
        expect(guardada).toMatchObject({
            cantidad: 1,
            precio_unitario: '15.00',
            juego_id: juego15.id,
            orden_id: orden.id,
            tipo: 'PRESTAMO',
            hora_fin: null
        });
        expect(await totalDe(orden.id)).toBe(15);
        expect(await totalDe(otraOrden.id)).toBe(0);
    });

    test.each([0, -1, 1.5, '1', null, 2_147_483_648])('cantidad %p: 400 y no cambia nada', async (cantidad) => {
        const { orden, linea } = await ordenConJuego(2);
        const res = await cambiar(linea.id, { cantidad, comentario: 'no se guarda' });
        expect(res.status).toBe(400);
        const guardada = await lineaDe(linea.id);
        expect(guardada.cantidad).toBe(2);
        expect(guardada.comentario).toBeNull();
        expect(await totalDe(orden.id)).toBe(30);
    });
});

describe('Subir la cantidad no se hace por aquí', () => {
    test('409 CANTIDAD_SOLO_BAJA y no guarda nada, tampoco el comentario', async () => {
        const { orden, linea } = await ordenConJuego(1);
        const res = await cambiar(linea.id, { cantidad: 2, comentario: 'no se guarda' });
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('CANTIDAD_SOLO_BAJA');
        const guardada = await lineaDe(linea.id);
        expect(guardada.cantidad).toBe(1);
        expect(guardada.comentario).toBeNull();
        expect(await totalDe(orden.id)).toBe(15);
    });
});

describe('Comentario', () => {
    test('se cambia sin tocar la cantidad ni el total; se guarda sin espacios a los lados', async () => {
        const { orden, linea } = await ordenConJuego(2);
        const res = await cambiar(linea.id, { comentario: '  Falta el dado azul  ' });
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ cantidad: 2, comentario: 'Falta el dado azul' });
        expect(await totalDe(orden.id)).toBe(30);
    });

    test('vacío lo borra (queda null)', async () => {
        const { linea } = await ordenConJuego(1, 'Falta el dado azul');
        expect((await cambiar(linea.id, { comentario: '' })).status).toBe(200);
        expect((await lineaDe(linea.id)).comentario).toBeNull();
    });

    test('cantidad y comentario a la vez', async () => {
        const { orden, linea } = await ordenConJuego(3);
        const res = await cambiar(linea.id, { cantidad: 2, comentario: 'Mesa del fondo' });
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ cantidad: 2, comentario: 'Mesa del fondo' });
        expect(await totalDe(orden.id)).toBe(30);
    });

    test.each([['x'.repeat(256)], [123]])('comentario inválido: 400 y no cambia nada', async (comentario) => {
        const { linea } = await ordenConJuego(2);
        const res = await cambiar(linea.id, { cantidad: 1, comentario });
        expect(res.status).toBe(400);
        expect(await lineaDe(linea.id)).toMatchObject({ cantidad: 2, comentario: null });
    });

    test('la huella del préstamo no cambia: un reintento del POST con su clave sigue siendo un reintento (#282)', async () => {
        const orden = await abrirOrden();
        const clave = '3f1c2b9a-6d4e-4c1a-9b7f-2a5e8d0c4b16';
        const cuerpo = { orden_id: orden.id, juego_id: juego15.id, cantidad: 2, clave };
        const primero = await mesero.post('/ordenes-juegos').send(cuerpo);
        expect(primero.status).toBe(201);
        expect((await cambiar(primero.body.id, { cantidad: 1, comentario: 'Nota' })).status).toBe(200);

        const reintento = await mesero.post('/ordenes-juegos').send(cuerpo);
        expect(reintento.status).toBe(200);
        expect(reintento.body).toMatchObject({ id: primero.body.id, repetido: true });
        expect(await totalDe(orden.id)).toBe(15);
    });
});

describe('Lo que lo impide (409, sin cambios)', () => {
    test('404 si la línea no existe', async () => {
        expect((await cambiar(999999, { cantidad: 1 })).status).toBe(404);
    });

    test('la orden ya está cobrada', async () => {
        const { orden, linea } = await ordenConJuego(2);
        expect((await cobrarEnEfectivo(cajero, orden.id)).status).toBe(201);
        const res = await cambiar(linea.id, { cantidad: 1 });
        expect(res.status).toBe(409);
        expect((await lineaDe(linea.id)).cantidad).toBe(2);
    });

    test('ITEM_PAGADO: no baja por debajo de las copias pagadas en la cuenta por ítems (#36)', async () => {
        const { orden, linea } = await ordenConJuego(3);
        // Un café para que la orden siga abierta después de pagar las 3 copias
        const cafe = await producto('Cappuccino');
        await mesero.post('/ordenes-productos').send({ orden_id: orden.id, producto_id: cafe.id, cantidad: 1 });
        const cobro = await cajero.post(`/ordenes/${orden.id}/cobros`).send({
            juegos: [{ id: linea.id, cantidad: 2 }],
            pagos: [{ tipo: 'EFECTIVO', monto: 30 }]
        });
        expect(cobro.status).toBe(201);

        const res = await cambiar(linea.id, { cantidad: 1 });
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({ codigo: 'ITEM_PAGADO', pagadas: 2 });
        expect((await lineaDe(linea.id)).cantidad).toBe(3);

        // Hasta las pagadas sí se puede
        expect((await cambiar(linea.id, { cantidad: 2 })).status).toBe(200);
    });

    test('ITEM_CON_DESCUENTO: un descuento propio en Bs no puede quedar mayor que la línea (#248)', async () => {
        const { orden, linea } = await ordenConJuego(2); // 30 Bs
        const d = await cajero
            .post(`/ordenes/${orden.id}/descuento`)
            .send({ monto: 20, comentario: 'Prueba #42', item: { tipo: 'juego', id: linea.id } });
        expect(d.status).toBe(200);
        expect(await totalDe(orden.id)).toBe(10);

        const res = await cambiar(linea.id, { cantidad: 1 }); // 15 < 20
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('ITEM_CON_DESCUENTO');
        expect((await lineaDe(linea.id)).cantidad).toBe(2);
        expect(await totalDe(orden.id)).toBe(10);
    });

    test('un descuento propio en % baja con la línea y el total se recalcula', async () => {
        const { orden, linea } = await ordenConJuego(2); // 30 Bs
        const d = await cajero
            .post(`/ordenes/${orden.id}/descuento`)
            .send({ porcentaje: 50, comentario: 'Prueba #42', item: { tipo: 'juego', id: linea.id } });
        expect(d.status).toBe(200);
        expect(await totalDe(orden.id)).toBe(15);

        expect((await cambiar(linea.id, { cantidad: 1 })).status).toBe(200);
        expect(await totalDe(orden.id)).toBe(7.5);
    });

    test('con el día cerrado: 409 DIA_CERRADO', async () => {
        const { orden, linea } = await ordenConJuego(2);
        await sequelize.query(
            'UPDATE jornada SET cerrada_en = now(), cerrada_por = abierta_por WHERE cerrada_en IS NULL'
        );
        try {
            const res = await cambiar(linea.id, { cantidad: 1 });
            expect(res.status).toBe(409);
            expect(res.body.codigo).toBe('DIA_CERRADO');
            expect((await lineaDe(linea.id)).cantidad).toBe(2);
            expect(await totalDe(orden.id)).toBe(30);
        } finally {
            await sequelize.query(
                `UPDATE jornada SET cerrada_en = NULL, cerrada_por = NULL
                 WHERE id = (SELECT id FROM jornada ORDER BY abierta_en DESC LIMIT 1)`
            );
        }
    });

    test('la entrada por persona no se cambia aquí: 409 LINEA_DE_ENTRADA (va por PUT /ordenes/:id/entrada)', async () => {
        const config = (modo) =>
            admin.put('/configuracion/cobro').send({ modo_cobro_juegos: modo, precio_entrada: 10 });
        expect((await config('ENTRADA')).status).toBe(200);
        try {
            const orden = await abrirOrden();
            const cargar = await mesero.put(`/ordenes/${orden.id}/entrada`).send({ personas: 4 });
            expect(cargar.status).toBe(200);

            const res = await cambiar(cargar.body.entrada.id, { cantidad: 2, comentario: 'x' });
            expect(res.status).toBe(409);
            expect(res.body.codigo).toBe('LINEA_DE_ENTRADA');
            expect(await lineaDe(cargar.body.entrada.id)).toMatchObject({ cantidad: 4, comentario: null });
            expect(await totalDe(orden.id)).toBe(40);
        } finally {
            expect((await config('TAMANO')).status).toBe(200);
        }
    });
});

describe('Pedidos a la vez (#124)', () => {
    test('bajar la cantidad mientras se cobran esas copias: gana uno solo y nada se pierde', async () => {
        const cafe = await producto('Cappuccino');
        const rondas = [];
        for (let i = 0; i < 4; i++) {
            const { orden, linea } = await ordenConJuego(3);
            // Un café para que la orden siga abierta después de pagar las 3 copias
            await mesero.post('/ordenes-productos').send({ orden_id: orden.id, producto_id: cafe.id, cantidad: 1 });
            rondas.push({ orden, linea });
        }
        // Si gana el PUT, el cobro de 3 copias ya no tiene 3 (409); si gana el cobro, el PUT da ITEM_PAGADO
        const estados = await repetirCarrera(rondas.length, (ronda) => {
            const { orden, linea } = rondas[ronda - 1];
            return [
                cambiar(linea.id, { cantidad: 1 }),
                cajero.post(`/ordenes/${orden.id}/cobros`).send({
                    juegos: [{ id: linea.id, cantidad: 3 }],
                    pagos: [{ tipo: 'EFECTIVO', monto: 45 }]
                })
            ];
        });
        for (const ronda of estados) expect(ronda.filter((s) => s < 300)).toHaveLength(1);
        for (const ronda of estados) expect(ronda.filter((s) => s === 409)).toHaveLength(1);

        // Cada orden queda coherente: o la línea bajó a 1 y no hay cobro, o tiene 3 y están pagadas
        for (const { orden, linea } of rondas) {
            const cuenta = (await cajero.get(`/ordenes/${orden.id}/cuenta`)).body;
            const cantidad = (await lineaDe(linea.id)).cantidad;
            if (cantidad === 1) expect(cuenta).toMatchObject({ total: 33, pagado: 0 });
            else expect(cuenta).toMatchObject({ total: 63, pagado: 45 });
        }
    });
});
