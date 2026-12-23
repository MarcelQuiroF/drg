'use strict';

// Migración del flujo de asistencias (#331) con datos: down → up sin perder empleados ni asistencias.
// Jest corre los archivos de a uno, así que este puede bajarla y volver a subirla; la deja migrada.
const { Sequelize } = require('sequelize');
const { Asistencia, Empleado, Horario, sequelize } = require('../../src/models');
const migracion = require('../../src/migrations/20261223120000-completar-flujo-de-asistencias');

const qi = sequelize.getQueryInterface();
const filas = async (sql) => (await sequelize.query(sql))[0];
const COLUMNAS = `SELECT column_name FROM information_schema.columns
    WHERE (table_name = 'asistencia' AND column_name ~ '^(aprobada_|descuento_quitado_)')
       OR (table_name = 'empleado' AND column_name = 'autoriza_asistencias')`;
const EMPLEADOS = 'SELECT id, ci, nombre, contrasenia, rol, activo, "updatedAt" FROM empleado ORDER BY id';
const ASISTENCIAS = `SELECT id, empleado_id, horario_id, estado, aprobado, descuento_id, anulada_por,
    fecha_hora_llegada, "deletedAt" FROM asistencia ORDER BY id`;

let confirmada;

beforeAll(async () => {
    const empleado = await Empleado.create({
        nombre: 'Migración #331',
        ci: '331990LP',
        contrasenia: 'una-de-prueba',
        rol: 'MESERO',
        autoriza_asistencias: true
    });
    const horario = await Horario.create({ dia: 'LUNES', hora_entrada: '10:00:00', empleado_id: empleado.id });
    confirmada = await Asistencia.create({
        empleado_id: empleado.id,
        horario_id: horario.id,
        estado: 'FALTA',
        aprobado: true,
        aprobada_por: empleado.id,
        aprobada_en: new Date(),
        descuento_quitado_por: empleado.id,
        descuento_quitado_en: new Date()
    });
});

test('down y up conservan los empleados y las asistencias; las columnas nuevas vuelven vacías', async () => {
    const antes = [await filas(EMPLEADOS), await filas(ASISTENCIAS)];
    expect(await filas(COLUMNAS)).toHaveLength(5);

    await migracion.down(qi, Sequelize);
    expect(await filas(COLUMNAS)).toEqual([]);
    expect([await filas(EMPLEADOS), await filas(ASISTENCIAS)]).toEqual(antes);

    await migracion.up(qi, Sequelize);
    expect(await filas(COLUMNAS)).toHaveLength(5);
    expect([await filas(EMPLEADOS), await filas(ASISTENCIAS)]).toEqual(antes);
    // Nadie gana ni pierde el permiso al migrar, y una llegada ya confirmada sigue confirmada
    expect(await filas('SELECT id FROM empleado WHERE autoriza_asistencias IS NOT NULL')).toEqual([]);
    expect(await Asistencia.findByPk(confirmada.id)).toMatchObject({ aprobado: true, aprobada_por: null });
});

test('la base no acepta un descuento quitado sin decir quién lo quitó', async () => {
    await expect(
        filas(`UPDATE asistencia SET descuento_quitado_en = now() WHERE id = ${confirmada.id}`)
    ).rejects.toThrow(/asistencia_descuento_quitado_completo/);
});
