'use strict';

// Migración del CI normalizado de los empleados (#571) con datos: up → down → up sin perder filas, normaliza los
// CI que ya existen y se detiene nombrando a los empleados que chocan (sin cambiar nada). Jest corre los archivos
// de a uno (maxWorkers: 1), así que este archivo puede bajar y volver a subir la migración; la deja migrada.
const { Sequelize } = require('sequelize');
const { sequelize } = require('../../src/models');
const migracion = require('../../src/migrations/20270102100000-normalizar-ci-de-empleado');

const qi = sequelize.getQueryInterface();
const filas = async (sql, replacements) => (await sequelize.query(sql, { replacements }))[0];
const indices = async () =>
    (await filas("SELECT indexname FROM pg_indexes WHERE indexname LIKE 'empleado_ci%'")).map((i) => i.indexname);
const EMPLEADOS = 'SELECT * FROM empleado ORDER BY id';
const empleado = async (nombre, ci, { borrado = false, activo = true } = {}) =>
    (
        await filas(
            `INSERT INTO empleado (nombre, ci, contrasenia, rol, activo, sesion_web, sesion_pedidos, "deletedAt")
             VALUES (:nombre, :ci, 'x', 'MESERO', :activo, gen_random_uuid(), gen_random_uuid(),
                     ${borrado ? 'now()' : 'NULL'}) RETURNING id`,
            { nombre, ci, activo }
        )
    )[0].id;
const ciDe = async (id) => (await filas('SELECT ci FROM empleado WHERE id = :id', { id }))[0].ci;

test('down vuelve a la restricción anterior y no cambia ningún empleado', async () => {
    const antes = await filas(EMPLEADOS);
    expect(antes.length).toBeGreaterThan(1);
    await migracion.down(qi, Sequelize);
    expect(await indices()).toEqual(['empleado_ci_key']);
    expect(await filas(EMPLEADOS)).toEqual(antes);
});

test('up se detiene, nombra a los empleados que chocan y no cambia nada', async () => {
    const ana = await empleado('Ana Rojas', '7700123LP');
    const ana2 = await empleado('Ana R.', '7700123 lp', { activo: false });
    const luis = await empleado('Luis Paz', '7700124lp');
    const luis2 = await empleado('Luis P.', '7700124LP', { borrado: true });
    const antes = await filas(EMPLEADOS);

    const error = await migracion.up(qi, Sequelize).catch((e) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toMatch(/^Migración detenida/);
    expect(error.message).toContain(
        `7700123LP: Ana Rojas (id ${ana}, CI "7700123LP") y Ana R. (id ${ana2}, CI "7700123 lp", desactivado)`
    );
    expect(error.message).toContain(
        `7700124LP: Luis Paz (id ${luis}, CI "7700124lp") y Luis P. (id ${luis2}, CI "7700124LP", borrado)`
    );
    expect(await indices()).toEqual(['empleado_ci_key']);
    expect(await filas(EMPLEADOS)).toEqual(antes);

    // Se corrige como dice el mensaje
    for (const id of [ana2, luis2]) {
        await filas(`UPDATE empleado SET ci = ci || '-VIEJO' WHERE id = :id`, { id });
    }
});

test('up normaliza los CI, cambia la restricción y conserva todo lo demás', async () => {
    const conEspacios = await empleado('Con espacios', ' 7700200 lp');
    const vacio = await empleado('CI vacío', '   ');
    const sinCi = await empleado('Sin CI', null);
    const sinElCi = (empleados) => empleados.map((e) => ({ ...e, ci: undefined }));
    const antes = sinElCi(await filas(EMPLEADOS));

    await migracion.up(qi, Sequelize);

    expect(await indices()).toEqual(['empleado_ci_unico']);
    expect(sinElCi(await filas(EMPLEADOS))).toEqual(antes);
    expect(await ciDe(conEspacios)).toBe('7700200LP');
    expect(await ciDe(vacio)).toBeNull();
    expect(await ciDe(sinCi)).toBeNull();
});

test('con la migración arriba, la base rechaza el mismo CI escrito distinto, también contra un borrado', async () => {
    const violaElIndice = (promesa) =>
        expect(promesa).rejects.toMatchObject({ parent: { constraint: 'empleado_ci_unico' } });
    await violaElIndice(empleado('A mano', '7700200lp '));
    await violaElIndice(empleado('A mano', '7700124lp-viejo'));
});
