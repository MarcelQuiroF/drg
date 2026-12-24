'use strict';

// Migración de las suscripciones a los avisos (#386) con datos: up → down → up sin tocar a los empleados, y lo que
// exige la base. Jest corre los archivos de a uno: la deja migrada.
const { Sequelize } = require('sequelize');
const { sequelize } = require('../../src/models');
const migracion = require('../../src/migrations/20261224160000-crear-suscripcion-aviso');

const qi = sequelize.getQueryInterface();
const filas = async (sql) => (await sequelize.query(sql))[0];
const EMPLEADOS = 'SELECT * FROM empleado ORDER BY id';
const CUANTAS = 'SELECT count(*)::int AS n FROM suscripcion_aviso';
const insertar = (endpoint, empleadoId) =>
    filas(`INSERT INTO suscripcion_aviso (empleado_id, endpoint, p256dh, auth, sesion, vence_en)
           VALUES (${empleadoId}, '${endpoint}', 'p', 'a', gen_random_uuid(), now())`);

test('up → down → up no cambia ningún empleado', async () => {
    const antes = await filas(EMPLEADOS);
    expect(antes.length).toBeGreaterThan(1);
    await insertar('https://uno', antes[0].id);

    await migracion.down(qi, Sequelize);
    expect((await filas("SELECT to_regclass('suscripcion_aviso') AS tabla"))[0].tabla).toBeNull();
    expect(await filas(EMPLEADOS)).toEqual(antes);

    await migracion.up(qi, Sequelize);
    expect(await filas(CUANTAS)).toEqual([{ n: 0 }]);
    expect(await filas(EMPLEADOS)).toEqual(antes);
});

test('un celular es una sola fila, y se va con su empleado', async () => {
    const [{ id }] = await filas(`INSERT INTO empleado (nombre, ci, contrasenia, rol, "createdAt", "updatedAt")
                                  VALUES ('Temporal', '8699999LP', 'x', 'MESERO', now(), now()) RETURNING id`);
    await insertar('https://dos', id);
    await expect(insertar('https://dos', id)).rejects.toMatchObject({
        parent: { constraint: 'suscripcion_aviso_endpoint_unico' }
    });
    await filas(`DELETE FROM empleado WHERE id = ${id}`);
    expect(await filas(CUANTAS)).toEqual([{ n: 0 }]);
});
