'use strict';

// Celulares extranjeros en las Dragomonedas (#392, RN-23, P-27). El número decide de quién son las monedas: un
// extranjero se escribe siempre con + y nunca puede terminar en el cliente de un número boliviano. La regla del
// formato se prueba en frontend/tests/telefono.test.js; aquí, que toda la API la use de punta a punta.
const request = require('supertest');
const { randomUUID } = require('crypto');
const app = require('../../src/app');
const { comoRol, cobrarEnEfectivo } = require('../soporte/api');
const { producto, mesaLibre } = require('../soporte/datos');
const { comprobarSaldos } = require('../soporte/puntos');
const { reiniciarLimites, LIMITES } = require('../../src/middlewares/consultaPublica');
const { Cliente } = require('../../src/models');

let mesero;
let cajero;
let admin;

beforeAll(async () => {
    mesero = await comoRol('MESERO');
    cajero = await comoRol('CAJERO');
    admin = await comoRol('ADMIN');
    await admin.put('/puntos/configuracion').send({ valor_bs: 0.5 }).expect(200);
});
beforeEach(reiniciarLimites);
afterEach(comprobarSaldos);

async function ordenNueva() {
    const mesa = await mesaLibre();
    const orden = (await mesero.post('/ordenes').send({ mesa_id: mesa.id })).body.orden;
    const cafe = await producto('Cappuccino');
    await mesero.post('/ordenes-productos').send({ orden_id: orden.id, producto_id: cafe.id, cantidad: 1 }).expect(201);
    return orden;
}
const ajustar = (telefono, puntos) =>
    admin.post('/puntos/ajustes').send({ clave: randomUUID(), telefono, puntos, motivo: 'Prueba' });
const consultarPublico = (telefono) => request(app).post('/api/v1/publico/puntos').send({ telefono });
const clientesCon = (telefono) => Cliente.findAll({ where: { telefono } });

test('un cliente extranjero junta, canjea y consulta sus Dragomonedas, y siempre es el mismo cliente', async () => {
    const escrito = '+54 9 11 2345-6789';
    const celular = '+5491123456789';

    // Ya había reservado con ese número, que en las reservas se acepta desde antes
    const reservo = await cajero.post('/clientes').send({ nombre: 'Turista', telefono: escrito }).expect(201);

    // 1. Se le dan 5 al cobrar
    const primera = await ordenNueva();
    const cobro = (await cobrarEnEfectivo(cajero, primera.id)).body.cobro;
    const asignar = (telefono) =>
        cajero
            .post('/puntos/asignaciones')
            .send({ clave: randomUUID(), cobro_id: cobro.id, lineas: [{ telefono, puntos: 5 }] });
    const asignado = await asignar(escrito);
    expect(asignado.status).toBe(201);
    expect(asignado.body.lineas).toMatchObject([{ cliente_id: reservo.body.id, telefono: celular, saldo: 5 }]);

    // Escrito de otra forma sigue siendo el mismo número: no recibe dos veces en el mismo cobro
    const otraVez = await asignar('+5491123456789');
    expect(otraVez.status).toBe(409);
    expect(otraVez.body).toMatchObject({ codigo: 'NUMERO_YA_RECIBIO', telefonos: [celular] });

    // 2. El administrador le suma con un ajuste y con una carga masiva
    expect((await ajustar('+54 (911) 2345.6789', 3)).body.lineas).toMatchObject([{ telefono: celular, saldo: 8 }]);
    const carga = await admin.post('/puntos/carga-masiva').send({
        clave: randomUUID(),
        motivo: 'Torneo',
        lineas: [
            { telefono: celular, puntos: 2 },
            { telefono: '71110392', puntos: 1 }
        ]
    });
    expect(carga.status).toBe(201);
    expect(carga.body.lineas).toContainEqual(expect.objectContaining({ telefono: celular, saldo: 10 }));

    // 3. La caja ve su saldo y lo que devuelve la API se puede volver a mandar
    const saldos = await mesero.post('/puntos/saldos').send({ telefonos: [escrito, celular] });
    expect(saldos.body.saldos).toEqual([{ telefono: celular, puntos: 10, nuevo: false }]);

    // 4. Canjea en otra orden
    const segunda = await ordenNueva();
    const canjear = (puntos) =>
        cajero
            .post(`/ordenes/${segunda.id}/canjes`)
            .send({ clave: randomUUID(), comentario: 'Canje de Dragomonedas', telefono: escrito, puntos });
    const sinSaldo = await canjear(11);
    expect(sinSaldo.status).toBe(409);
    expect(sinSaldo.body).toMatchObject({ codigo: 'SALDO_INSUFICIENTE', telefono: celular, saldo: 10 });
    const canje = await canjear(4);
    expect(canje.status).toBe(201);
    expect(canje.body.canje).toMatchObject({ telefono: celular, puntos: 4, saldo: 6 });
    const cuenta = (await cajero.get(`/ordenes/${segunda.id}/cuenta`)).body;
    expect(cuenta.lista_descuentos[0].canje).toEqual({ telefono: celular, puntos: 4 });

    // 5. El panel lo muestra con +, y lo encuentra como se muestra o como se escribe
    for (const busqueda of [celular, '+54 9 11', '5491123456789', 'turista']) {
        const { body } = await admin.get(`/puntos/clientes?busqueda=${encodeURIComponent(busqueda)}`).expect(200);
        expect(body.clientes).toMatchObject([{ id: reservo.body.id, telefono: celular, puntos: 6 }]);
    }
    const historial = await admin.get(`/puntos/clientes/${reservo.body.id}/movimientos`).expect(200);
    expect(historial.body.cliente).toEqual({ id: reservo.body.id, telefono: celular, nombre: 'Turista', puntos: 6 });
    const control = await admin.get('/puntos/operaciones?tipo=CANJE').expect(200);
    expect(control.body.operaciones[0].lineas).toEqual([{ telefono: celular, puntos: -4 }]);
    const descuentos = await admin.get('/descuentos?con_canje=1').expect(200);
    expect(descuentos.body.descuentos[0].canje).toEqual({ telefono: celular, nombre: 'Turista', monedas: 4 });

    // 6. Consulta su saldo sin sesión
    for (const telefono of [escrito, celular]) {
        expect((await consultarPublico(telefono)).body).toEqual({ puntos: 6 });
    }

    // Todo quedó en un solo cliente, guardado sin el +
    expect(await Cliente.count({ where: { telefono: '5491123456789' }, paranoid: false })).toBe(1);
});

test('un número boliviano es el mismo cliente con y sin +591', async () => {
    await ajustar('71234392', 4).expect(201);
    expect((await ajustar('+591 7123-4392', 1)).body.lineas).toMatchObject([{ telefono: '71234392', saldo: 5 }]);
    expect((await consultarPublico('+591 71234392')).body).toEqual({ puntos: 5 });
    expect(await clientesCon('71234392')).toHaveLength(1);
});

test.each([
    ['boliviano con un dígito de más', '682503920'],
    ['extranjero sin el +', '5491123450392'],
    ['+591 que no es un celular boliviano', '+591 6825 039'],
    // La base guarda solo los dígitos: quedaría como el celular boliviano 68250392
    ['extranjero que se guardaría como uno boliviano', '+682 50392']
])('%s: 400 en toda la API y no toca ningún saldo', async (_caso, telefono) => {
    await ajustar('68250392', 7).expect((r) => expect([200, 201]).toContain(r.status));
    const antes = await Cliente.count();
    const saldo = (await consultarPublico('68250392')).body.puntos;

    const orden = await ordenNueva();
    const lineas = [{ telefono, puntos: 1 }];
    const clave = randomUUID();
    for (const res of [
        await ajustar(telefono, 1),
        await mesero.post('/puntos/saldos').send({ telefonos: [telefono] }),
        await admin.post('/puntos/carga-masiva').send({ clave, motivo: 'Prueba', lineas }),
        await cajero.post('/puntos/asignaciones').send({ clave, cobro_id: 1, lineas }),
        await cajero.post(`/ordenes/${orden.id}/canjes`).send({ clave, comentario: 'Canje', telefono, puntos: 1 }),
        await consultarPublico(telefono)
    ]) {
        expect(res.status).toBe(400);
        expect(res.body.codigo).toBe('NUMERO_INVALIDO');
    }
    expect(await Cliente.count()).toBe(antes);
    expect((await consultarPublico('68250392')).body.puntos).toBe(saldo);
});

test('la consulta pública cuenta juntas todas las formas de escribir un número extranjero', async () => {
    const formas = ['+12025550392', '+1 202 555 0392', '+1 (202) 555-0392'];
    for (let i = 0; i < LIMITES.MAX_POR_IP_Y_NUMERO; i++) {
        expect((await consultarPublico(formas[i % formas.length])).status).toBe(200);
    }
    expect((await consultarPublico(formas[0])).status).toBe(429);
});
