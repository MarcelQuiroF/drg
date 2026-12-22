'use strict';

// Migración de los identificadores de sesión (#191) con datos: up → down → up sin perder empleados.
// Jest corre los archivos de a uno (maxWorkers: 1), así que este archivo puede bajar y volver a subir
// la migración; la deja migrada.
const { Sequelize } = require('sequelize');
const { sequelize } = require('../../src/models');
const migracion = require('../../src/migrations/20261222100000-agregar-sesion-a-empleado');

const qi = sequelize.getQueryInterface();
const filas = async (sql) => (await sequelize.query(sql))[0];
const columnas = async () =>
    (
        await filas(
            "SELECT column_name FROM information_schema.columns WHERE table_name = 'empleado' AND column_name LIKE 'sesion%' ORDER BY 1"
        )
    ).map((c) => c.column_name);
const EMPLEADOS = 'SELECT id, ci, nombre, contrasenia, rol, activo, "updatedAt" FROM empleado ORDER BY id';

let antes;

beforeAll(async () => {
    antes = await filas(EMPLEADOS);
    expect(antes.length).toBeGreaterThan(1);
});

test('down quita las columnas y no cambia ningún empleado', async () => {
    await migracion.down(qi, Sequelize);
    expect(await columnas()).toEqual([]);
    expect(await filas(EMPLEADOS)).toEqual(antes);
});

test('up otra vez da a cada empleado que ya existía dos identificadores propios, sin cambiar lo demás', async () => {
    await migracion.up(qi, Sequelize);
    expect(await columnas()).toEqual(['sesion_pedidos', 'sesion_web']);
    expect(await filas(EMPLEADOS)).toEqual(antes);

    const ids = (await filas('SELECT sesion_web, sesion_pedidos FROM empleado')).flatMap(Object.values);
    expect(ids).not.toContain(null);
    expect(new Set(ids).size).toBe(antes.length * 2);
});

test('la base no deja a un empleado sin identificador', async () => {
    await expect(filas('UPDATE empleado SET sesion_web = NULL')).rejects.toThrow(/sesion_web/);
});
