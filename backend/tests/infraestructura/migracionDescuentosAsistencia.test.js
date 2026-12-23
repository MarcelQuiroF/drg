'use strict';

// Migración de los descuentos de asistencia (#335) con datos: down → up sin perder asistencias. Jest corre los
// archivos de a uno, así que este puede bajarla y volver a subirla; la deja migrada.
const { Sequelize } = require('sequelize');
const { Asistencia, DescuentoAtraso, Empleado, Horario, sequelize } = require('../../src/models');
const migracion = require('../../src/migrations/20261223130000-configurar-descuentos-de-asistencia');

const qi = sequelize.getQueryInterface();
const filas = async (sql) => (await sequelize.query(sql))[0];
const ASISTENCIAS = `SELECT id, empleado_id, horario_id, estado, aprobado, fecha_hora_llegada, "deletedAt"
    FROM asistencia ORDER BY id`;
const TRAMOS = `SELECT cantidad_tiempo, descuento_porcentual FROM descuento_atraso
    WHERE "deletedAt" IS NULL AND cantidad_tiempo IS NOT NULL ORDER BY cantidad_tiempo`;

const registros = {};
beforeAll(async () => {
    const empleado = await Empleado.create({
        nombre: 'Migración #335',
        ci: '335990LP',
        contrasenia: 'una-de-prueba',
        rol: 'MESERO'
    });
    const horario = await Horario.create({ dia: 'LUNES', hora_entrada: '10:00:00', empleado_id: empleado.id });
    const atraso = await DescuentoAtraso.findOne({ where: { descuento_porcentual: 20 } });
    const registrar = (dia, estado, descuento_id = null) =>
        Asistencia.create({
            empleado_id: empleado.id,
            horario_id: horario.id,
            fecha_hora_llegada: new Date(`2026-11-${dia}T10:21:00`),
            estado,
            descuento_id
        });
    registros.atraso = await registrar('02', 'PRESENTE', atraso.id);
    registros.falta = await registrar('09', 'FALTA');
    registros.permiso = await registrar('16', 'PERMISO');
});

test('down y up conservan asistencias y tramos; una falta vieja queda con el día y un permiso, sin descuento', async () => {
    const asistencias = await filas(ASISTENCIAS);
    const tramos = await filas(TRAMOS);
    expect(tramos).toHaveLength(3);

    await migracion.down(qi, Sequelize);
    expect(await filas(ASISTENCIAS)).toEqual(asistencias);
    expect(await filas(TRAMOS)).toEqual(tramos);
    // El esquema de antes: `descuento` entero y obligatorio
    expect(
        await filas(`SELECT data_type, is_nullable FROM information_schema.columns
                     WHERE table_name = 'descuento_atraso' AND column_name = 'descuento'`)
    ).toEqual([{ data_type: 'integer', is_nullable: 'NO' }]);

    await migracion.up(qi, Sequelize);
    expect(await filas(ASISTENCIAS)).toEqual(asistencias);
    expect(await filas(TRAMOS)).toEqual(tramos);
    const descuentoDe = async ({ id }) => {
        const { descuento_id } = await Asistencia.findByPk(id);
        return descuento_id && DescuentoAtraso.findByPk(descuento_id);
    };
    expect(await descuentoDe(registros.atraso)).toMatchObject({ motivo: 'ATRASO', descuento_porcentual: 20 });
    expect(await descuentoDe(registros.falta)).toMatchObject({ motivo: 'FALTA', descuento_porcentual: 100 });
    expect(await descuentoDe(registros.permiso)).toBeNull();
});

test('en un servidor sin seed (sin tramos), up carga los de RN-01', async () => {
    await migracion.down(qi, Sequelize);
    await filas('UPDATE asistencia SET descuento_id = NULL; DELETE FROM descuento_atraso;');
    await migracion.up(qi, Sequelize);
    expect(await filas(TRAMOS)).toEqual([
        { cantidad_tiempo: '00:10:00', descuento_porcentual: 10 },
        { cantidad_tiempo: '00:20:00', descuento_porcentual: 20 },
        { cantidad_tiempo: '00:25:01', descuento_porcentual: 100 }
    ]);
});

test('dos tramos vigentes iguales no frenan la migración: queda el primero, que es el que se aplicaba', async () => {
    await migracion.down(qi, Sequelize);
    await filas(`INSERT INTO descuento_atraso (cantidad_tiempo, descuento, descuento_porcentual)
                 VALUES ('00:10:00', 0, 99)`);
    await migracion.up(qi, Sequelize);
    expect((await filas(TRAMOS))[0]).toEqual({ cantidad_tiempo: '00:10:00', descuento_porcentual: 10 });
    expect(await filas(TRAMOS)).toHaveLength(3);
});
