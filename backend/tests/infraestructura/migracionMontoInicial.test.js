'use strict';

// Migración del monto inicial (#65) con datos: up → down → up sin perder días, resúmenes ni reaperturas. Jest
// corre los archivos de a uno, así que este puede bajarla y volver a subirla; la deja migrada.
const { Empleado, Jornada, JornadaReapertura, sequelize } = require('../../src/models');
const { USUARIOS } = require('../soporte/api');
const migracion = require('../../src/migrations/20261223140000-agregar-monto-inicial-a-jornada');

const qi = sequelize.getQueryInterface();
const filas = async (sql) => (await sequelize.query(sql))[0];
const JORNADAS = `SELECT id, fecha, abierta_por, abierta_en, cerrada_por, cerrada_en, resumen FROM jornada ORDER BY id`;
const REAPERTURAS = 'SELECT * FROM jornada_reapertura ORDER BY id';
const montos = async () => (await Jornada.findAll({ order: [['id', 'ASC']] })).map((j) => j.monto_inicial);

test('down y up conservan los días y sus resúmenes; los montos anotados se pierden y quedan en NULL, no en 0', async () => {
    const { id: por } = await Empleado.findOne({ where: { ci: USUARIOS.CAJERO.ci } });
    const cerrada = await Jornada.create({
        fecha: '2026-11-20',
        abierta_por: por,
        abierta_en: new Date('2026-11-20T18:00:00Z'),
        monto_inicial: 200,
        cerrada_por: por,
        cerrada_en: new Date('2026-11-21T02:00:00Z'),
        resumen: { efectivo: 340.5, caja: { esperado: 540.5, contado: 535.5, diferencia: -5, nota: null } }
    });
    await JornadaReapertura.create({
        jornada_id: cerrada.id,
        reabierta_por: por,
        reabierta_en: new Date('2026-11-21T01:00:00Z'),
        motivo: 'Prueba',
        cierre_anterior_por: por,
        cierre_anterior_en: new Date('2026-11-21T00:30:00Z'),
        resumen_anterior: { caja: { contado: 100 } }
    });
    // El día abierto de las pruebas no tiene monto: es como uno abierto antes de migrar
    expect(await montos()).toEqual([null, '200.00']);
    const [jornadas, reaperturas] = [await filas(JORNADAS), await filas(REAPERTURAS)];

    await migracion.down(qi);
    expect(await filas(JORNADAS)).toEqual(jornadas);
    expect(await filas(REAPERTURAS)).toEqual(reaperturas);

    await migracion.up(qi);
    expect(await filas(JORNADAS)).toEqual(jornadas);
    expect(await filas(REAPERTURAS)).toEqual(reaperturas);
    expect(await montos()).toEqual([null, null]);
});
