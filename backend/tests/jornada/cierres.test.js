'use strict';

// Historial de cierres en el panel del administrador (#347, RF-22 y RF-23): solo lectura de lo guardado.
const { comoRol, USUARIOS } = require('../soporte/api');
const { Empleado, Jornada, JornadaReapertura, sequelize } = require('../../src/models');

let admin;
let cajero;
let mesero;
let cajeroId;

beforeAll(async () => {
    admin = await comoRol('ADMIN');
    cajero = await comoRol('CAJERO');
    mesero = await comoRol('MESERO');
    cajeroId = (await Empleado.findOne({ where: { ci: USUARIOS.CAJERO.ci } })).id;
});

beforeEach(async () => {
    await sequelize.query('DELETE FROM jornada');
});

// Un cierre guardado a mano: lo que se prueba es que la ruta lo devuelve tal cual
const diaCerrado = (fecha, resumen, extra = {}) =>
    Jornada.create({
        fecha,
        abierta_por: cajeroId,
        abierta_en: `${fecha}T13:00:00Z`,
        cerrada_por: cajeroId,
        cerrada_en: `${fecha}T23:00:00Z`,
        resumen,
        ...extra
    });

describe('CI1 · lista de cierres', () => {
    test('días cerrados del más nuevo al más viejo, con lo guardado y sin el día abierto', async () => {
        const viejo = { ordenes: 3, ingresos: 50, efectivo: 20, qr: 30 };
        const nuevo = {
            ordenes: 1,
            ingresos: 40,
            efectivo: 40,
            qr: 0,
            caja: { esperado: 140, contado: 135, diferencia: -5, nota: 'Cambio mal dado' }
        };
        await diaCerrado('2026-12-01', viejo);
        await diaCerrado('2026-12-03', nuevo, { monto_inicial: '100.00' });
        await Jornada.create({ fecha: '2026-12-04', abierta_por: cajeroId, abierta_en: '2026-12-04T13:00:00Z' });

        const { body } = await admin.get('/jornadas/cierres').expect(200);
        expect(body).toMatchObject({ pagina: 1, por_pagina: 20, total: 2 });
        expect(body.cierres.map((c) => c.fecha)).toEqual(['2026-12-03', '2026-12-01']);
        const [conArqueo, sinArqueo] = body.cierres;
        expect(conArqueo.resumen).toEqual(nuevo);
        expect(conArqueo.monto_inicial).toBe('100.00');
        expect(conArqueo.abridor).toMatchObject({ id: cajeroId });
        expect(conArqueo.cerrador).toMatchObject({ id: cajeroId });
        expect(sinArqueo.resumen).toEqual(viejo);
        expect(sinArqueo.monto_inicial).toBeNull();
    });

    test('un día reabierto y vuelto a cerrar trae quién, por qué y el cierre anterior', async () => {
        const dia = await diaCerrado('2026-12-02', { efectivo: 30, qr: 0 });
        await JornadaReapertura.create({
            jornada_id: dia.id,
            reabierta_por: cajeroId,
            reabierta_en: '2026-12-02T23:30:00Z',
            motivo: 'Faltó una venta',
            cierre_anterior_por: cajeroId,
            cierre_anterior_en: '2026-12-02T22:00:00Z',
            resumen_anterior: { efectivo: 10, qr: 0 }
        });

        const { body } = await admin.get('/jornadas/cierres').expect(200);
        expect(body.total).toBe(1);
        expect(body.cierres[0].reaperturas).toEqual([
            expect.objectContaining({
                motivo: 'Faltó una venta',
                resumen_anterior: { efectivo: 10, qr: 0 },
                reabridor: expect.objectContaining({ id: cajeroId }),
                cerradorAnterior: expect.objectContaining({ id: cajeroId })
            })
        ]);
    });

    test('de a 20 por página, sin repetir ni saltar', async () => {
        const fechas = Array.from({ length: 22 }, (_, i) => `2026-11-${String(i + 1).padStart(2, '0')}`);
        for (const fecha of fechas) await diaCerrado(fecha, { efectivo: 0, qr: 0 });

        const primera = (await admin.get('/jornadas/cierres?pagina=1').expect(200)).body;
        const segunda = (await admin.get('/jornadas/cierres?pagina=2').expect(200)).body;
        expect(primera.cierres).toHaveLength(20);
        expect(segunda).toMatchObject({ pagina: 2, total: 22 });
        expect([...primera.cierres, ...segunda.cierres].map((c) => c.fecha)).toEqual([...fechas].reverse());
    });

    test.each(['0', '-1', '1.5', 'dos', ''])('página "%s": 400', async (pagina) => {
        await admin.get(`/jornadas/cierres?pagina=${pagina}`).expect(400);
    });
});

describe('CI2 · solo el administrador', () => {
    test('el cajero y el mesero reciben 403', async () => {
        await cajero.get('/jornadas/cierres').expect(403);
        await mesero.get('/jornadas/cierres').expect(403);
    });
});
