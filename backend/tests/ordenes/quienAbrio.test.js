'use strict';

// Quién abrió y quién cobró cada orden (#46, RF-13). Casos QA1 y QA2 de casos.md. Lo abierto sin internet se prueba en
// sinConexionLotes.test.js y sinConexionReintento.test.js.
const { randomUUID } = require('crypto');
const { comoRol, comoRolEnPedidos, cobrarEnEfectivo, USUARIOS } = require('../soporte/api');
const { juego, mesaLibre, fecharOrden } = require('../soporte/datos');
const { Empleado, Orden, sequelize } = require('../../src/models');

let admin;
let cajero;
let mesero;
let filas; // los empleados del seed, por rol
let catan; // 25 Bs

beforeAll(async () => {
    [admin, cajero, mesero] = await Promise.all(['ADMIN', 'CAJERO', 'MESERO'].map(comoRol));
    filas = Object.fromEntries(
        await Promise.all(
            ['ADMIN', 'CAJERO', 'MESERO'].map(async (rol) => [
                rol,
                await Empleado.findOne({ where: { ci: USUARIOS[rol].ci }, rejectOnEmpty: true })
            ])
        )
    );
    catan = await juego('Catan');
});

const persona = (rol) => ({ id: filas[rol].id, nombre: filas[rol].nombre });
const abrir = async (api, datos = {}) => {
    const mesa = await mesaLibre();
    const res = await api.post('/ordenes').send({ mesa_id: mesa.id, ...datos });
    expect(res.status).toBe(201);
    return res.body.orden;
};
const conCatan = async (api) => {
    const orden = await abrir(api);
    await api.post('/ordenes-juegos').send({ orden_id: orden.id, juego_id: catan.id, cantidad: 1 }).expect(201);
    return orden;
};
const abiertaPor = async (id) => (await Orden.findByPk(id)).abierta_por;

describe('QA1 · la orden guarda quién la abrió', () => {
    test('el empleado sale de la sesión: lo que mande el cuerpo no cuenta', async () => {
        const orden = await abrir(mesero, { abierta_por: filas.ADMIN.id, empleado_id: filas.ADMIN.id });
        expect(orden.abierta_por).toBe(filas.MESERO.id);
        expect(await abiertaPor(orden.id)).toBe(filas.MESERO.id);
        expect(await abiertaPor((await abrir(cajero)).id)).toBe(filas.CAJERO.id);
    });

    test('también desde la aplicación del personal', async () => {
        const orden = await abrir(await comoRolEnPedidos('MESERO'));
        expect(await abiertaPor(orden.id)).toBe(filas.MESERO.id);
    });

    test('un reintento con la misma clave, de otra persona, no cambia quién la abrió', async () => {
        const clave = randomUUID();
        const orden = await abrir(mesero, { clave });
        const reintento = await cajero.post('/ordenes').send({ mesa_id: orden.mesa_id, clave }).expect(200);
        expect(reintento.body).toMatchObject({ repetido: true, orden: { id: orden.id } });
        expect(await abiertaPor(orden.id)).toBe(filas.MESERO.id);
    });

    test('moverla, cambiar sus notas o cobrarla otra persona no cambia quién la abrió', async () => {
        const orden = await conCatan(mesero);
        const destino = await mesaLibre();
        await cajero.post(`/ordenes/${orden.id}/mover`).send({ mesa_id: destino.id }).expect(200);
        await cajero.put(`/ordenes/${orden.id}`).send({ notas: 'Cumpleaños', abierta_por: 1 }).expect(200);
        expect((await cobrarEnEfectivo(cajero, orden.id)).status).toBe(201);
        expect(await abiertaPor(orden.id)).toBe(filas.MESERO.id);
    });
});

describe('QA2 · GET /reportes/ordenes: las órdenes de un día', () => {
    const DIA = '2026-10-05';
    const delDia = async (fecha = DIA) => (await admin.get(`/reportes/ordenes?fecha=${fecha}`).expect(200)).body;

    test('dice quién abrió la orden y quién registró cada cobro', async () => {
        const orden = await conCatan(mesero);
        const cobrar = (api, pagos) => api.post(`/ordenes/${orden.id}/cobros`).send({ pagos }).expect(201);
        await cobrar(cajero, [
            { tipo: 'EFECTIVO', monto: 6 },
            { tipo: 'QR', monto: 4 }
        ]);
        await fecharOrden(orden.id, `${DIA}T15:00:00Z`);

        const parcial = (await delDia()).ordenes.find((o) => o.id === orden.id);
        expect(parcial).toMatchObject({
            abierta_en: `${DIA}T15:00:00.000Z`,
            abierta_por: persona('MESERO'),
            mesa: { id: orden.mesa_id },
            estado: 'PARCIAL',
            total: 25,
            cobrada_en: null
        });
        expect(parcial.cobros).toEqual([
            {
                id: expect.any(Number),
                fecha: `${DIA}T15:00:00.000Z`,
                monto: 10,
                pagos: [
                    { tipo: 'EFECTIVO', monto: 6 },
                    { tipo: 'QR', monto: 4 }
                ],
                registrado_por: persona('CAJERO')
            }
        ]);

        await cobrar(admin, [{ tipo: 'EFECTIVO', monto: 15 }]);
        const cobrada = (await delDia()).ordenes.find((o) => o.id === orden.id);
        expect(cobrada).toMatchObject({ estado: 'COBRADA', cobrada_en: expect.any(String) });
        expect(cobrada.cobros.map((c) => [c.monto, c.registrado_por])).toEqual([
            [10, persona('CAJERO')],
            [15, persona('ADMIN')]
        ]);
    });

    test('una orden de antes del cambio sale sin quién la abrió, aunque se sepa quién cobró', async () => {
        const orden = await conCatan(mesero);
        expect((await cobrarEnEfectivo(cajero, orden.id)).status).toBe(201);
        await sequelize.query('UPDATE orden SET abierta_por = NULL WHERE id = :id', { replacements: { id: orden.id } });
        await fecharOrden(orden.id, '2026-10-06T15:00:00Z');

        const { ordenes } = await delDia('2026-10-06');
        expect(ordenes).toHaveLength(1);
        expect(ordenes[0]).toMatchObject({ abierta_por: null, cobros: [{ registrado_por: persona('CAJERO') }] });
    });

    test('el día es el de Bolivia y el de la apertura; de la más nueva a la más vieja', async () => {
        const [primera, ultima, siguiente] = [await abrir(mesero), await abrir(cajero), await abrir(mesero)];
        await fecharOrden(primera.id, '2026-10-08T04:00:00Z'); // 00:00 del 08 en Bolivia
        await fecharOrden(ultima.id, '2026-10-09T03:59:59Z'); // 23:59:59 del 08
        await fecharOrden(siguiente.id, '2026-10-09T04:00:00Z'); // 00:00 del 09

        const { fecha, ordenes } = await delDia('2026-10-08');
        expect(fecha).toBe('2026-10-08');
        expect(ordenes.map((o) => o.id)).toEqual([ultima.id, primera.id]);
    });

    test('nombra a quien ya no trabaja en el local, y no muestra órdenes borradas ni cobros anulados', async () => {
        const seFue = await Empleado.create({
            nombre: 'Empleado que se fue',
            ci: '7654321LP',
            contrasenia: 'clave-de-prueba',
            rol: 'MESERO'
        });
        const orden = await conCatan(cajero);
        const borrada = await abrir(cajero);
        await admin.delete(`/ordenes/${borrada.id}`).expect(200);
        const cobro = (await cajero.post(`/ordenes/${orden.id}/cobros`).send({ pagos: [{ tipo: 'QR', monto: 5 }] }))
            .body.cobro;
        await cajero.delete(`/ordenes/${orden.id}/cobros/${cobro.id}`).expect(200);
        await Orden.update({ abierta_por: seFue.id }, { where: { id: orden.id } });
        await seFue.destroy();
        for (const { id } of [orden, borrada]) await fecharOrden(id, '2026-10-12T15:00:00Z');

        const { ordenes } = await delDia('2026-10-12');
        expect(ordenes).toHaveLength(1);
        expect(ordenes[0]).toMatchObject({
            id: orden.id,
            estado: 'ABIERTA',
            abierta_por: { id: seFue.id, nombre: 'Empleado que se fue' },
            cobros: []
        });
    });

    test('sin fecha es hoy', async () => {
        const orden = await abrir(mesero);
        const { body } = await admin.get('/reportes/ordenes').expect(200);
        expect(body.ordenes.map((o) => o.id)).toContain(orden.id);
    });

    test.each(['05/10/2026', '2026-02-31', '2026-13-01', 'ayer'])('fecha "%s": 400', async (fecha) => {
        await admin.get(`/reportes/ordenes?fecha=${encodeURIComponent(fecha)}`).expect(400);
    });
});

describe('QA2 · solo el administrador', () => {
    test('el cajero y el mesero reciben 403', async () => {
        await cajero.get('/reportes/ordenes').expect(403);
        await mesero.get('/reportes/ordenes').expect(403);
    });
});
