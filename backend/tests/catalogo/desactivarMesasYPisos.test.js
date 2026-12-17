'use strict';

// Mesas y pisos: se desactivan, no se borran (RF-03, RN-09, #48). No se desactiva una mesa con una
// orden abierta o reservas pendientes, ni un piso con mesas activas; y una mesa activa no queda en un
// piso desactivado.
const { comoRol } = require('../soporte/api');
const { mesaLibre } = require('../soporte/datos');
const { repetirCarrera } = require('../soporte/carreras');
const configuracionService = require('../../src/services/configuracionService');
const { Mesa, Piso, Orden, Cliente, sequelize } = require('../../src/models');

let admin;
let mesero;
let cliente;
let contadorPisos = 900;

beforeAll(async () => {
    admin = await comoRol('ADMIN');
    mesero = await comoRol('MESERO');
    cliente = await Cliente.create({ nombre: 'Cliente de la reserva' });
});

const desactivarMesa = (mesa) => admin.put(`/mesas/${mesa.id}`).send({ activo: false });
const activarMesa = (mesa) => admin.put(`/mesas/${mesa.id}`).send({ activo: true });
const desactivarPiso = (piso) => admin.put(`/pisos/${piso.id}`).send({ activo: false });

async function pisoNuevo(datos = {}) {
    contadorPisos += 1;
    return Piso.create({ nombre: `Piso de prueba ${contadorPisos}`, numero: contadorPisos, ...datos });
}

// Reserva a `minutos` de ahora (negativo: ya pasó su hora). Por SQL porque el modelo no deja guardar
// una hora pasada (isFuture).
async function reservar(mesa, minutos, estado = 'PENDIENTE') {
    const [[{ id }]] = await sequelize.query(
        `INSERT INTO reserva (hora, estado, cliente_id, mesa_id, "createdAt", "updatedAt")
         VALUES (now() + make_interval(mins => :minutos), :estado, :cliente, :mesa, now(), now())
         RETURNING id`,
        { replacements: { minutos, estado, cliente: cliente.id, mesa: mesa.id } }
    );
    return id;
}

async function abrirOrden(mesa) {
    const res = await mesero.post('/ordenes').send({ mesa_id: mesa.id });
    expect(res.status).toBe(201);
    return res.body.orden;
}

async function sigueActiva(modelo) {
    await modelo.reload();
    return modelo.activo;
}

describe('DM1 · desactivar una mesa', () => {
    test('una mesa libre se desactiva y ya no se le abre una orden', async () => {
        const mesa = await mesaLibre();
        const res = await desactivarMesa(mesa);
        expect(res.status).toBe(200);
        expect(res.body.activo).toBe(false);
        expect((await mesero.post('/ordenes').send({ mesa_id: mesa.id })).status).toBe(409);
    });

    test('con una orden abierta responde 409 MESA_CON_ORDEN_ABIERTA; liberada la mesa, se desactiva', async () => {
        const mesa = await mesaLibre();
        const orden = await abrirOrden(mesa);

        const res = await desactivarMesa(mesa);
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('MESA_CON_ORDEN_ABIERTA');
        expect(res.body.message).toBe(
            'La mesa tiene una orden abierta: cóbrala o muévela a otra mesa antes de desactivarla.'
        );
        expect(await sigueActiva(mesa)).toBe(true);

        // "Liberar mesa": la orden vacía se borra (#44)
        expect((await mesero.delete(`/ordenes/${orden.id}`)).status).toBe(200);
        expect((await desactivarMesa(mesa)).status).toBe(200);
    });

    test('"activo": "false" como texto también pasa por la revisión', async () => {
        const mesa = await mesaLibre();
        await abrirOrden(mesa);
        const res = await admin.put(`/mesas/${mesa.id}`).send({ activo: 'false' });
        expect(res.status).toBe(409);
        expect(await sigueActiva(mesa)).toBe(true);
    });

    test('desactivar con el formulario completo (nombre, capacidad y activo) también revisa la orden', async () => {
        const mesa = await mesaLibre();
        await abrirOrden(mesa);
        const res = await admin
            .put(`/mesas/${mesa.id}`)
            .send({ nombre: 'Nombre nuevo', numero: mesa.numero, piso_id: mesa.piso_id, activo: false });
        expect(res.status).toBe(409);
        await mesa.reload();
        expect(mesa.nombre).not.toBe('Nombre nuevo'); // no cambia nada
    });

    test('con una reserva pendiente, aunque sea de otro día, responde 409 MESA_CON_RESERVAS', async () => {
        const mesa = await mesaLibre();
        const manana = await reservar(mesa, 24 * 60);
        const pasado = await reservar(mesa, 48 * 60);

        const res = await desactivarMesa(mesa);
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('MESA_CON_RESERVAS');
        expect(res.body.reservas).toEqual([manana, pasado]);
        expect(res.body.message).toMatch(/^La mesa tiene 2 reservas pendientes \(la próxima, el \d\d\/\d\d a las/);
        expect(await sigueActiva(mesa)).toBe(true);
    });

    test('una reserva atrasada que todavía está dentro de la tolerancia también cuenta', async () => {
        const mesa = await mesaLibre();
        const { minutos_tolerancia: tolerancia } = await configuracionService.leer(['minutos_tolerancia']);
        await reservar(mesa, -Math.floor(tolerancia / 2));
        const res = await desactivarMesa(mesa);
        expect(res.status).toBe(409);
        expect(res.body.message).toMatch(/^La mesa tiene una reserva pendiente/);
    });

    test('las reservas vencidas, canceladas o que ya llegaron no la frenan', async () => {
        const mesa = await mesaLibre();
        const { minutos_tolerancia: tolerancia } = await configuracionService.leer(['minutos_tolerancia']);
        await reservar(mesa, -(tolerancia + 30)); // pasó la tolerancia: ya venció aunque diga PENDIENTE
        await reservar(mesa, 60, 'CANCELADA');
        await reservar(mesa, 60, 'LLEGO');
        expect((await desactivarMesa(mesa)).status).toBe(200);
    });

    test('una mesa ya desactivada se puede editar aunque tenga reservas', async () => {
        const mesa = await mesaLibre({ activo: false });
        await reservar(mesa, 60);
        expect((await admin.put(`/mesas/${mesa.id}`).send({ nombre: 'Guardada', activo: false })).status).toBe(200);
    });
});

describe('DP1 · desactivar un piso', () => {
    test('con mesas activas responde 409 PISO_CON_MESAS_ACTIVAS; con sus mesas desactivadas, se desactiva', async () => {
        const piso = await pisoNuevo();
        const una = await mesaLibre({ piso_id: piso.id });
        const otra = await mesaLibre({ piso_id: piso.id });
        await mesaLibre({ piso_id: piso.id, activo: false }); // las desactivadas no cuentan

        const res = await desactivarPiso(piso);
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('PISO_CON_MESAS_ACTIVAS');
        expect(res.body.mesas_activas).toBe(2);
        expect(res.body.message).toBe('El piso tiene 2 mesas activas: desactívalas antes de desactivar el piso.');
        expect(await sigueActiva(piso)).toBe(true);

        expect((await desactivarMesa(una)).status).toBe(200);
        expect((await desactivarMesa(otra)).status).toBe(200);
        expect((await desactivarPiso(piso)).status).toBe(200);
        expect(await sigueActiva(piso)).toBe(false);
    });

    test('un piso sin mesas se desactiva y se vuelve a activar', async () => {
        const piso = await pisoNuevo();
        expect((await desactivarPiso(piso)).status).toBe(200);
        expect((await admin.put(`/pisos/${piso.id}`).send({ activo: true })).status).toBe(200);
    });
});

describe('DP2 · una mesa activa no queda en un piso desactivado', () => {
    test('activar una mesa de un piso desactivado responde 409 PISO_DESACTIVADO', async () => {
        const piso = await pisoNuevo();
        const mesa = await mesaLibre({ piso_id: piso.id, activo: false });
        await piso.update({ activo: false });

        const res = await activarMesa(mesa);
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('PISO_DESACTIVADO');
        expect(res.body.message).toBe(
            `El piso ${piso.nombre} está desactivado: actívalo antes de activar o agregar mesas en él.`
        );
        expect(await sigueActiva(mesa)).toBe(false);

        // Sigue siendo editable mientras quede desactivada
        expect((await admin.put(`/mesas/${mesa.id}`).send({ nombre: 'Renombrada' })).status).toBe(200);
    });

    test('crear una mesa activa en un piso desactivado responde 409; desactivada, se puede', async () => {
        const piso = await pisoNuevo({ activo: false });
        const activa = await admin.post('/mesas').send({ nombre: 'Nueva', numero: 1, piso_id: piso.id });
        expect(activa.status).toBe(409);
        expect(activa.body.codigo).toBe('PISO_DESACTIVADO');

        const apagada = await admin
            .post('/mesas')
            .send({ nombre: 'Nueva', numero: 1, piso_id: piso.id, activo: false });
        expect(apagada.status).toBe(201);
        expect(apagada.body.activo).toBe(false);
    });

    test('mudar una mesa activa a un piso desactivado responde 409', async () => {
        const destino = await pisoNuevo({ activo: false });
        const mesa = await mesaLibre();
        const res = await admin.put(`/mesas/${mesa.id}`).send({ piso_id: destino.id });
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('PISO_DESACTIVADO');
    });

    test('crear una mesa en un piso que no existe sigue respondiendo 400; mudarla a uno así, también', async () => {
        const res = await admin.post('/mesas').send({ nombre: 'Sin piso', numero: 1, piso_id: 999999 });
        expect(res.status).toBe(400);
        expect(res.body.message).toBe('El Piso especificado no existe.');

        const apagada = await mesaLibre({ activo: false });
        expect((await admin.put(`/mesas/${apagada.id}`).send({ piso_id: 999999 })).status).toBe(400); // antes, 500
    });
});

describe('DB1 · las mesas y los pisos no se borran (RN-09)', () => {
    test('DELETE /mesas/:id y DELETE /pisos/:id ya no existen: responden 404 y no borran nada', async () => {
        const piso = await pisoNuevo();
        const mesa = await mesaLibre({ piso_id: piso.id });

        expect((await admin.delete(`/mesas/${mesa.id}`)).status).toBe(404);
        expect((await admin.delete(`/pisos/${piso.id}`)).status).toBe(404);

        expect(await Mesa.findByPk(mesa.id)).not.toBeNull();
        expect(await Piso.findByPk(piso.id)).not.toBeNull();
    });
});

describe('DC1 · cambios a la vez', () => {
    const rondas = 8;

    test('desactivar una mesa mientras se le abre una orden: nunca queda una orden abierta en una mesa apagada', async () => {
        const mesas = [];
        for (let i = 0; i < rondas; i++) mesas.push(await mesaLibre());

        const estados = await repetirCarrera(rondas, (n) => [
            desactivarMesa(mesas[n - 1]),
            mesero.post('/ordenes').send({ mesa_id: mesas[n - 1].id })
        ]);
        // Gana la que llega primero: 200 (desactivó) o 201 (abrió la orden); la otra, 409
        for (const ronda of estados)
            expect([
                [200, 409],
                [201, 409]
            ]).toContainEqual(ronda);

        for (const mesa of mesas) {
            await mesa.reload();
            const abiertas = await Orden.count({ where: { mesa_id: mesa.id, finalizado: false } });
            if (!mesa.activo) expect(abiertas).toBe(0);
        }
    });

    test('desactivar un piso mientras se activa una de sus mesas: nunca queda una mesa activa en un piso apagado', async () => {
        const casos = [];
        for (let i = 0; i < rondas; i++) {
            const piso = await pisoNuevo();
            casos.push({ piso, mesa: await mesaLibre({ piso_id: piso.id, activo: false }) });
        }

        const estados = await repetirCarrera(rondas, (n) => [
            desactivarPiso(casos[n - 1].piso),
            activarMesa(casos[n - 1].mesa)
        ]);
        expect(estados).toEqual(Array(rondas).fill([200, 409]));

        for (const { piso, mesa } of casos) {
            await piso.reload();
            await mesa.reload();
            expect(piso.activo || !mesa.activo).toBe(true);
        }
    });
});
