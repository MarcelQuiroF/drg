'use strict';

// Dragomonedas, el núcleo (#164; plan de puntos v2, §12, pruebas 1 a 5 y 8 a 12). La concurrencia
// (6 y 7) está en concurrencia.test.js y la migración (13) en tests/infraestructura/migracionPuntos.test.js.
// La 14 (las pruebas de cobro y de reservas que ya existían pasan sin cambios) es la suite completa.
const { randomUUID } = require('crypto');
const { comoRol } = require('../soporte/api');
const { producto, mesaLibre } = require('../soporte/datos');
const { Cliente, Cobro, Jornada, MovimientoPuntos, OperacionPuntos, sequelize } = require('../../src/models');
const { comprobarSaldos } = require('../soporte/puntos');

let mesero;
let cajero;
let admin;

beforeAll(async () => {
    mesero = await comoRol('MESERO');
    cajero = await comoRol('CAJERO');
    admin = await comoRol('ADMIN');
});

// Prueba 10: después de cada prueba, el saldo de cada cliente es la suma de su historial
afterEach(comprobarSaldos);

// Una orden con 2 Cappuccino (18) cobrada en efectivo. Devuelve la orden y el cobro.
async function cobroNuevo(api = cajero) {
    const orden = (await mesero.post('/ordenes').send({ mesa_id: (await mesaLibre()).id })).body.orden;
    const cappuccino = await producto('Cappuccino');
    await mesero.post('/ordenes-productos').send({ orden_id: orden.id, producto_id: cappuccino.id, cantidad: 2 });
    const res = await api.post(`/ordenes/${orden.id}/cobros`).send({ pagos: [{ tipo: 'EFECTIVO', monto: 18 }] });
    expect(res.status).toBe(201);
    return { orden, cobro: res.body.cobro };
}

const asignar = (api, cobroId, lineas, clave = randomUUID()) =>
    api.post('/puntos/asignaciones').send({ clave, cobro_id: cobroId, lineas });
const ajustar = (api, telefono, puntos, motivo = 'Corrección', clave = randomUUID()) =>
    api.post('/puntos/ajustes').send({ clave, telefono, puntos, motivo });
const saldoDe = async (telefono) => (await Cliente.findOne({ where: { telefono } }))?.puntos ?? null;

describe('Asignar Dragomonedas después de un cobro', () => {
    test('1 · a dos números nuevos: crea los dos clientes sin nombre, con su saldo, y guarda el cobro y quién', async () => {
        const { cobro } = await cobroNuevo();
        const res = await asignar(cajero, cobro.id, [
            { telefono: '+591 7111-0001', puntos: 5 },
            { telefono: '61110002', puntos: 3 }
        ]);
        expect(res.status).toBe(201);
        expect(res.body.repetida).toBe(false);
        expect(res.body.lineas.map((l) => [l.telefono, l.puntos, l.saldo]).sort()).toEqual([
            ['61110002', 3, 3],
            ['71110001', 5, 5]
        ]);

        const clientes = await Cliente.findAll({ where: { telefono: ['71110001', '61110002'] } });
        expect(clientes).toHaveLength(2);
        expect(clientes.every((c) => c.nombre === null)).toBe(true);

        const operacion = await OperacionPuntos.findByPk(res.body.operacion.id);
        const cajeroDb = await sequelize.query("SELECT id FROM empleado WHERE ci = '2345678LP'", { plain: true });
        expect(operacion).toMatchObject({ tipo: 'ASIGNACION', cobro_id: cobro.id, registrado_por: cajeroDb.id });
        const lineas = await MovimientoPuntos.findAll({ where: { operacion_id: operacion.id } });
        expect(lineas.every((m) => m.cobro_id === cobro.id)).toBe(true);
    });

    test('el mesero también asigna (D5: también cobra)', async () => {
        const { cobro } = await cobroNuevo(mesero);
        const res = await asignar(mesero, cobro.id, [{ telefono: '71110003', puntos: 2 }]);
        expect(res.status).toBe(201);
    });

    test('2 · a un número que ya es cliente de reservas: suma a ese cliente y no crea otro', async () => {
        const reserva = await cajero.post('/clientes').send({ nombre: 'Ana Reservas', telefono: '7111 0004' });
        expect(reserva.status).toBe(201);
        expect(reserva.body.telefono).toBe('71110004');
        const { cobro } = await cobroNuevo();

        const res = await asignar(cajero, cobro.id, [{ telefono: '71110004', puntos: 4 }]);
        expect(res.status).toBe(201);
        expect(res.body.lineas[0].cliente_id).toBe(reserva.body.id);
        expect(await Cliente.count({ where: { telefono: '71110004' } })).toBe(1);
        expect((await Cliente.findByPk(reserva.body.id)).puntos).toBe(4);
    });

    test('3 · la misma clave dos veces: una sola operación y la segunda responde repetida', async () => {
        const { cobro } = await cobroNuevo();
        const clave = randomUUID();
        const lineas = [{ telefono: '71110005', puntos: 5 }];
        const primera = await asignar(cajero, cobro.id, lineas, clave);
        const segunda = await asignar(cajero, cobro.id, lineas, clave);
        expect(primera.status).toBe(201);
        expect(segunda.status).toBe(200);
        expect(segunda.body.repetida).toBe(true);
        expect(segunda.body.operacion.id).toBe(primera.body.operacion.id);
        expect(segunda.body.lineas).toEqual(primera.body.lineas);
        expect(await OperacionPuntos.count({ where: { clave } })).toBe(1);
        expect(await saldoDe('71110005')).toBe(5);
    });

    test('3 · la misma clave con otras líneas (u otro empleado): 409 CLAVE_USADA y nada cambia', async () => {
        const { cobro } = await cobroNuevo();
        const clave = randomUUID();
        expect((await asignar(cajero, cobro.id, [{ telefono: '71110006', puntos: 1 }], clave)).status).toBe(201);

        const otras = await asignar(cajero, cobro.id, [{ telefono: '71110006', puntos: 9 }], clave);
        expect(otras.status).toBe(409);
        expect(otras.body.codigo).toBe('CLAVE_USADA');
        const otro = await asignar(mesero, cobro.id, [{ telefono: '71110006', puntos: 1 }], clave);
        expect(otro.status).toBe(409);
        expect(otro.body.codigo).toBe('CLAVE_USADA');
        expect(await saldoDe('71110006')).toBe(1);
    });

    test('un reintento de algo ya guardado responde repetida aunque el cobro se haya anulado después', async () => {
        const { orden, cobro } = await cobroNuevo();
        const clave = randomUUID();
        const lineas = [{ telefono: '71110007', puntos: 2 }];
        expect((await asignar(cajero, cobro.id, lineas, clave)).status).toBe(201);
        expect((await cajero.delete(`/ordenes/${orden.id}/cobros/${cobro.id}`)).status).toBe(200);
        const reintento = await asignar(cajero, cobro.id, lineas, clave);
        expect(reintento.status).toBe(200);
        expect(reintento.body.repetida).toBe(true);
        expect(await saldoDe('71110007')).toBe(0);
    });

    test('4 · el mismo número dos veces en el mismo cobro: 409 NUMERO_YA_RECIBIO', async () => {
        const { cobro } = await cobroNuevo();
        expect((await asignar(cajero, cobro.id, [{ telefono: '71110008', puntos: 3 }])).status).toBe(201);
        const res = await asignar(cajero, cobro.id, [
            { telefono: '71110009', puntos: 1 },
            { telefono: '7111 0008', puntos: 3 }
        ]);
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('NUMERO_YA_RECIBIO');
        expect(res.body.telefonos).toEqual(['71110008']);
        // Todo o nada: el otro número de la operación rechazada tampoco quedó creado
        expect(await saldoDe('71110009')).toBeNull();
        expect(await saldoDe('71110008')).toBe(3);
    });

    test('el mismo número en otro cobro sí recibe', async () => {
        const uno = await cobroNuevo();
        const dos = await cobroNuevo();
        expect((await asignar(cajero, uno.cobro.id, [{ telefono: '71110010', puntos: 3 }])).status).toBe(201);
        expect((await asignar(cajero, dos.cobro.id, [{ telefono: '71110010', puntos: 2 }])).status).toBe(201);
        expect(await saldoDe('71110010')).toBe(5);
    });

    test('5 · un cobro anulado o que no existe: 404', async () => {
        const { orden, cobro } = await cobroNuevo();
        expect((await cajero.delete(`/ordenes/${orden.id}/cobros/${cobro.id}`)).status).toBe(200);
        expect((await asignar(cajero, cobro.id, [{ telefono: '71110011', puntos: 1 }])).status).toBe(404);
        expect((await asignar(cajero, 999999, [{ telefono: '71110011', puntos: 1 }])).status).toBe(404);
        expect(await saldoDe('71110011')).toBeNull();
    });

    test('5 · un cobro de un día ya cerrado: 409 COBRO_DE_DIA_CERRADO', async () => {
        const { cobro } = await cobroNuevo();
        const jornada = await Jornada.findOne({ where: { cerrada_en: null } });
        await Cobro.update(
            { fecha: new Date(new Date(jornada.abierta_en).getTime() - 3600 * 1000) },
            { where: { id: cobro.id } }
        );
        const res = await asignar(cajero, cobro.id, [{ telefono: '71110012', puntos: 1 }]);
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('COBRO_DE_DIA_CERRADO');
    });

    test('5 · con el día cerrado: 409 DIA_CERRADO', async () => {
        const { cobro } = await cobroNuevo();
        await sequelize.query(
            'UPDATE jornada SET cerrada_en = now(), cerrada_por = abierta_por WHERE cerrada_en IS NULL'
        );
        try {
            const res = await asignar(cajero, cobro.id, [{ telefono: '71110013', puntos: 1 }]);
            expect(res.status).toBe(409);
            expect(res.body.codigo).toBe('DIA_CERRADO');
            expect(await saldoDe('71110013')).toBeNull();
        } finally {
            await sequelize.query(
                `UPDATE jornada SET cerrada_en = NULL, cerrada_por = NULL
                 WHERE id = (SELECT id FROM jornada ORDER BY abierta_en DESC LIMIT 1)`
            );
        }
    });

    test('⚠ topes de prueba (P-24): más de 5 puntos a un número (#382) o más de 10 números: 400', async () => {
        const { cobro } = await cobroNuevo();
        const muchos = await asignar(cajero, cobro.id, [{ telefono: '71110014', puntos: 6 }]);
        expect(muchos.status).toBe(400);
        expect(muchos.body).toMatchObject({ codigo: 'TOPE_DE_PUNTOS', tope: 5 });
        const numeros = Array.from({ length: 11 }, (_, i) => ({
            telefono: `7120${String(i).padStart(4, '0')}`,
            puntos: 1
        }));
        const varios = await asignar(cajero, cobro.id, numeros);
        expect(varios.status).toBe(400);
        expect(varios.body.codigo).toBe('TOPE_DE_NUMEROS');
        expect((await asignar(cajero, cobro.id, numeros.slice(0, 10))).status).toBe(201);
    });

    test.each([
        ['un número que no es celular boliviano', { telefono: '41234567', puntos: 1 }],
        ['un número corto', { telefono: '7123', puntos: 1 }],
        ['puntos en 0', { telefono: '71110015', puntos: 0 }],
        ['puntos con decimales', { telefono: '71110015', puntos: 1.5 }],
        ['puntos negativos', { telefono: '71110015', puntos: -3 }]
    ])('400 con %s', async (_caso, linea) => {
        const { cobro } = await cobroNuevo();
        expect((await asignar(cajero, cobro.id, [linea])).status).toBe(400);
    });

    test('400 sin clave, sin líneas o con el mismo número dos veces en la misma operación', async () => {
        const { cobro } = await cobroNuevo();
        const linea = { telefono: '71110016', puntos: 1 };
        expect((await cajero.post('/puntos/asignaciones').send({ cobro_id: cobro.id, lineas: [linea] })).status).toBe(
            400
        );
        expect((await asignar(cajero, cobro.id, [])).status).toBe(400);
        expect((await asignar(cajero, cobro.id, [linea, { telefono: '7111-0016', puntos: 2 }])).status).toBe(400);
        expect(await saldoDe('71110016')).toBeNull();
    });
});

describe('Saldos', () => {
    test('POST /puntos/saldos: el saldo de cada número, y 0 con "nuevo" si todavía no es cliente', async () => {
        const { cobro } = await cobroNuevo();
        await asignar(cajero, cobro.id, [{ telefono: '71120001', puntos: 5 }]);
        const res = await mesero.post('/puntos/saldos').send({ telefonos: ['+591 71120001', '71129999'] });
        expect(res.status).toBe(200);
        expect(res.body.saldos).toEqual([
            { telefono: '71120001', puntos: 5, nuevo: false },
            { telefono: '71129999', puntos: 0, nuevo: true }
        ]);
        // Consultar no crea clientes
        expect(await saldoDe('71129999')).toBeNull();
    });

    test('400 sin números, con más de 50 o con un número inválido', async () => {
        expect((await mesero.post('/puntos/saldos').send({ telefonos: [] })).status).toBe(400);
        const muchos = Array.from({ length: 51 }, (_, i) => `713${String(i).padStart(5, '0')}`);
        expect((await mesero.post('/puntos/saldos').send({ telefonos: muchos })).status).toBe(400);
        expect((await mesero.post('/puntos/saldos').send({ telefonos: ['abc'] })).status).toBe(400);
    });
});

describe('Anular un cobro revierte sus puntos (en la misma transacción)', () => {
    test('8 · revierte los puntos de cada número del cobro', async () => {
        const { orden, cobro } = await cobroNuevo();
        await asignar(cajero, cobro.id, [
            { telefono: '71130001', puntos: 5 },
            { telefono: '71130002', puntos: 2 }
        ]);
        expect((await cajero.delete(`/ordenes/${orden.id}/cobros/${cobro.id}`)).status).toBe(200);
        expect(await saldoDe('71130001')).toBe(0);
        expect(await saldoDe('71130002')).toBe(0);

        const reversion = await OperacionPuntos.findOne({ where: { tipo: 'REVERSION', cobro_id: cobro.id } });
        const lineas = await MovimientoPuntos.findAll({
            where: { operacion_id: reversion.id },
            order: [['id', 'ASC']]
        });
        expect(lineas.map((m) => m.puntos).sort()).toEqual([-2, -5]);
        expect(lineas.every((m) => m.revierte_a !== null && m.cobro_id === null)).toBe(true);
    });

    test('8 · si el cliente ya tiene menos, revierte solo lo que tiene y la anulación no falla', async () => {
        const { orden, cobro } = await cobroNuevo();
        await asignar(cajero, cobro.id, [
            { telefono: '71130003', puntos: 5 },
            { telefono: '71130004', puntos: 4 }
        ]);
        // El admin le resta 2 al primero y los 4 al segundo
        expect((await ajustar(admin, '71130003', -2)).status).toBe(201);
        expect((await ajustar(admin, '71130004', -4)).status).toBe(201);

        const res = await cajero.delete(`/ordenes/${orden.id}/cobros/${cobro.id}`);
        expect(res.status).toBe(200);
        expect(await Cobro.findByPk(cobro.id)).toBeNull();
        expect(await saldoDe('71130003')).toBe(0);
        expect(await saldoDe('71130004')).toBe(0);
        const reversion = await OperacionPuntos.findOne({ where: { tipo: 'REVERSION', cobro_id: cobro.id } });
        const lineas = await MovimientoPuntos.findAll({ where: { operacion_id: reversion.id } });
        // La diferencia queda a la vista: -3 de 5, y 0 de 4
        expect(lineas.map((m) => m.puntos).sort((a, b) => a - b)).toEqual([-3, 0]);
    });

    test('un cobro sin puntos se anula igual que antes, sin crear una reversión', async () => {
        const { orden, cobro } = await cobroNuevo();
        expect((await cajero.delete(`/ordenes/${orden.id}/cobros/${cobro.id}`)).status).toBe(200);
        expect(await OperacionPuntos.count({ where: { cobro_id: cobro.id } })).toBe(0);
    });

    test('una línea ya revertida a mano no se revierte otra vez al anular', async () => {
        const { orden, cobro } = await cobroNuevo();
        const a = await asignar(cajero, cobro.id, [
            { telefono: '71130005', puntos: 3 },
            { telefono: '71130006', puntos: 2 }
        ]);
        const linea = a.body.lineas.find((l) => l.telefono === '71130005');
        const manual = await admin
            .post(`/puntos/movimientos/${linea.movimiento_id}/reversion`)
            .send({ clave: randomUUID(), motivo: 'Número mal escrito' });
        expect(manual.status).toBe(201);

        expect((await cajero.delete(`/ordenes/${orden.id}/cobros/${cobro.id}`)).status).toBe(200);
        const reversion = await OperacionPuntos.findOne({ where: { tipo: 'REVERSION', cobro_id: cobro.id } });
        const lineas = await MovimientoPuntos.findAll({ where: { operacion_id: reversion.id } });
        expect(lineas.map((m) => m.puntos)).toEqual([-2]);
        expect(await saldoDe('71130005')).toBe(0);
        expect(await saldoDe('71130006')).toBe(0);
    });
});

describe('Ajustes y reversiones del administrador', () => {
    test('un ajuste positivo crea el número si no existe; uno negativo resta', async () => {
        expect((await ajustar(admin, '71140001', 20, 'Tarjeta de papel')).status).toBe(201);
        const res = await ajustar(admin, '71140001', -5);
        expect(res.status).toBe(201);
        expect(res.body.lineas[0]).toMatchObject({ telefono: '71140001', puntos: -5, saldo: 15 });
        expect(res.body.operacion).toMatchObject({ tipo: 'AJUSTE', motivo: 'Corrección' });
    });

    test('9 · un ajuste que dejaría el saldo negativo: 409 SALDO_INSUFICIENTE y nada cambia', async () => {
        await ajustar(admin, '71140002', 3);
        const res = await ajustar(admin, '71140002', -4);
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('SALDO_INSUFICIENTE');
        expect(await saldoDe('71140002')).toBe(3);
        const cliente = await Cliente.findOne({ where: { telefono: '71140002' } });
        expect(await MovimientoPuntos.count({ where: { cliente_id: cliente.id } })).toBe(1);

        const nuevo = await ajustar(admin, '71140003', -1);
        expect(nuevo.status).toBe(409);
        expect(nuevo.body.codigo).toBe('SALDO_INSUFICIENTE');
        expect(await saldoDe('71140003')).toBeNull();
    });

    test('un ajuste sin motivo o con 0 puntos: 400', async () => {
        expect((await ajustar(admin, '71140004', 5, '  ')).status).toBe(400);
        expect((await ajustar(admin, '71140004', 0)).status).toBe(400);
        expect((await ajustar(admin, '71140004', 'diez')).status).toBe(400);
    });

    test('revertir un movimiento: deja el saldo como estaba, y no se revierte dos veces ni se revierte una reversión', async () => {
        const a = await ajustar(admin, '71140005', 8);
        const id = a.body.lineas[0].movimiento_id;
        const res = await admin
            .post(`/puntos/movimientos/${id}/reversion`)
            .send({ clave: randomUUID(), motivo: 'Error' });
        expect(res.status).toBe(201);
        expect(res.body.lineas[0]).toMatchObject({ puntos: -8, saldo: 0, revierte_a: id });

        const otra = await admin
            .post(`/puntos/movimientos/${id}/reversion`)
            .send({ clave: randomUUID(), motivo: 'Otra' });
        expect(otra.status).toBe(409);
        expect(otra.body.codigo).toBe('YA_REVERTIDO');
        const deReversion = await admin
            .post(`/puntos/movimientos/${res.body.lineas[0].movimiento_id}/reversion`)
            .send({ clave: randomUUID(), motivo: 'Error' });
        expect(deReversion.status).toBe(409);
        expect(deReversion.body.codigo).toBe('ES_REVERSION');
        expect(
            (await admin.post('/puntos/movimientos/999999/reversion').send({ clave: randomUUID(), motivo: 'x' })).status
        ).toBe(404);
    });

    test('revertir un movimiento cuyos puntos el cliente ya no tiene: 409 SALDO_INSUFICIENTE', async () => {
        const a = await ajustar(admin, '71140006', 5);
        await ajustar(admin, '71140006', -3);
        const res = await admin
            .post(`/puntos/movimientos/${a.body.lineas[0].movimiento_id}/reversion`)
            .send({ clave: randomUUID(), motivo: 'Error' });
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('SALDO_INSUFICIENTE');
        expect(await saldoDe('71140006')).toBe(2);
    });

    test('11 · el cajero y el mesero reciben 403 en ajustes y reversiones; el admin puede', async () => {
        const a = await ajustar(admin, '71140007', 4);
        expect(a.status).toBe(201);
        const id = a.body.lineas[0].movimiento_id;
        for (const api of [cajero, mesero]) {
            expect((await ajustar(api, '71140007', 1)).status).toBe(403);
            expect(
                (await api.post(`/puntos/movimientos/${id}/reversion`).send({ clave: randomUUID(), motivo: 'x' }))
                    .status
            ).toBe(403);
        }
        expect(await saldoDe('71140007')).toBe(4);
    });
});

describe('Clientes y configuración', () => {
    test('12 · crear o editar un cliente con un teléfono que ya existe: 409, no 500', async () => {
        const uno = await cajero.post('/clientes').send({ nombre: 'Uno', telefono: '71150001' });
        expect(uno.status).toBe(201);
        const repetido = await cajero.post('/clientes').send({ nombre: 'Dos', telefono: '+591 7115-0001' });
        expect(repetido.status).toBe(409);
        expect(repetido.body.message).toMatch(/teléfono/);

        const dos = await cajero.post('/clientes').send({ nombre: 'Dos', telefono: '71150002' });
        const editado = await cajero.put(`/clientes/${dos.body.id}`).send({ telefono: '71150001' });
        expect(editado.status).toBe(409);
    });

    test('un cliente borrado no ocupa su número', async () => {
        const viejo = await cajero.post('/clientes').send({ nombre: 'Viejo', telefono: '71150003' });
        expect((await admin.delete(`/clientes/${viejo.body.id}`)).status).toBe(200);
        expect((await cajero.post('/clientes').send({ nombre: 'Nuevo', telefono: '71150003' })).status).toBe(201);
    });

    test('un teléfono que no es un número: 400', async () => {
        const res = await cajero.post('/clientes').send({ nombre: 'Letras', telefono: 'llamar a casa' });
        expect(res.status).toBe(400);
    });

    test('PUT /clientes no cambia las Dragomonedas ni deja vaciar el nombre', async () => {
        const c = await cajero.post('/clientes').send({ nombre: 'Pide puntos', telefono: '71150004', puntos: 500 });
        expect(c.status).toBe(201);
        expect((await Cliente.findByPk(c.body.id)).puntos).toBe(0);
        expect((await cajero.put(`/clientes/${c.body.id}`).send({ puntos: 999 })).status).toBe(200);
        expect((await Cliente.findByPk(c.body.id)).puntos).toBe(0);
        expect((await cajero.put(`/clientes/${c.body.id}`).send({ nombre: null })).status).toBe(400);
    });

    test('⚠ D10: un cliente con Dragomonedas no se borra (409); sin saldo, sí', async () => {
        await ajustar(admin, '71150005', 2);
        const cliente = await Cliente.findOne({ where: { telefono: '71150005' } });
        const res = await admin.delete(`/clientes/${cliente.id}`);
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('CLIENTE_CON_PUNTOS');
        await ajustar(admin, '71150005', -2);
        expect((await admin.delete(`/clientes/${cliente.id}`)).status).toBe(200);
    });

    test('12 · la lista de clientes (buscador de reservas) incluye a los clientes sin nombre', async () => {
        await ajustar(admin, '71150006', 1);
        const res = await mesero.get('/clientes');
        expect(res.status).toBe(200);
        const sinNombre = res.body.find((c) => c.telefono === '71150006');
        expect(sinNombre).toMatchObject({ nombre: null, puntos: 1 });
    });

    test('PUT /configuracion no cambia las claves puntos_, ni siquiera el admin (400)', async () => {
        for (const api of [cajero, admin]) {
            const res = await api
                .put('/configuracion')
                .send({ configuraciones: [{ clave: 'puntos_max_por_numero', valor: 1000 }] });
            expect(res.status).toBe(400);
        }
        const fila = await sequelize.query("SELECT valor FROM configuracion WHERE clave = 'puntos_max_por_numero'", {
            plain: true
        });
        // Desde #230 la base guarda el valor como texto
        expect(fila.valor).toBe('5');
    });
});
