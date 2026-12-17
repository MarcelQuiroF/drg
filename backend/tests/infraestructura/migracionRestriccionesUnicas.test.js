'use strict';

// Migración de las restricciones únicas de #274 con datos, no solo en una base vacía: up → down → up
// sin perder filas, normaliza los CI que ya existen y se detiene con un mensaje que lista los
// duplicados (sin cambiar nada). Jest corre los archivos de a uno (maxWorkers: 1), así que este
// archivo puede bajar y volver a subir la migración; la deja migrada, como estaba.
const { Sequelize } = require('sequelize');
const { sequelize } = require('../../src/models');
const migracion = require('../../src/migrations/20261217100000-agregar-restricciones-unicas');

const qi = sequelize.getQueryInterface();
const INDICES = ['categoria_nombre_unico', 'cliente_ci_unico', 'mesa_numero_por_piso'];

const filas = async (sql, replacements) => (await sequelize.query(sql, { replacements }))[0];
const contar = async (tabla) => (await filas(`SELECT count(*)::int AS n FROM ${tabla}`))[0].n;
const indices = async () =>
    (
        await filas('SELECT indexname FROM pg_indexes WHERE indexname IN (:nombres) ORDER BY indexname', {
            nombres: INDICES
        })
    ).map((i) => i.indexname);
const insertar = async (sql, replacements) => (await filas(`${sql} RETURNING id`, replacements))[0].id;
const categoria = (nombre, tipo, borrada = false) =>
    insertar(
        `INSERT INTO categoria (nombre, tipo, "createdAt", "updatedAt", "deletedAt")
         VALUES (:nombre, :tipo, now(), now(), ${borrada ? 'now()' : 'NULL'})`,
        { nombre, tipo }
    );
const cliente = (nombre, ci, borrado = false) =>
    insertar(
        `INSERT INTO cliente (nombre, ci, "createdAt", "updatedAt", "deletedAt")
         VALUES (:nombre, :ci, now(), now(), ${borrado ? 'now()' : 'NULL'})`,
        { nombre, ci }
    );
const mesa = (numero, pisoId, borrada = false) =>
    insertar(
        `INSERT INTO mesa (nombre, numero, piso_id, "createdAt", "updatedAt", "deletedAt")
         VALUES ('Mesa de la migración', :numero, :pisoId, now(), now(), ${borrada ? 'now()' : 'NULL'})`,
        { numero, pisoId }
    );
const ciDe = async (id) => (await filas('SELECT ci FROM cliente WHERE id = :id', { id }))[0].ci;

let piso;
let otroPiso;

beforeAll(async () => {
    [piso, otroPiso] = (await filas('SELECT id FROM piso ORDER BY id LIMIT 2')).map((p) => p.id);
    expect(otroPiso).toBeDefined();
});

test('down quita los tres índices y no borra filas', async () => {
    const antes = [await contar('categoria'), await contar('cliente'), await contar('mesa')];
    await migracion.down(qi, Sequelize);
    expect(await indices()).toEqual([]);
    expect([await contar('categoria'), await contar('cliente'), await contar('mesa')]).toEqual(antes);
});

describe('up se detiene con un mensaje que lista los duplicados, y no cambia nada', () => {
    let creados;

    beforeAll(async () => {
        creados = {
            categorias: [await categoria('Clásicos', 'JUEGO'), await categoria(' clásicos ', 'JUEGO')],
            clientes: [await cliente('Uno', '7700123LP'), await cliente('Dos', '7700123 lp ')],
            mesas: [await mesa(901, piso), await mesa(901, piso)]
        };
    });

    test('lista las categorías, los clientes y las mesas repetidos con sus ids', async () => {
        const [c1, c2] = creados.categorias;
        const [k1, k2] = creados.clientes;
        const [m1, m2] = creados.mesas;
        const error = await migracion.up(qi, Sequelize).catch((e) => e);
        expect(error).toBeInstanceOf(Error);
        expect(error.message).toMatch(/^Migración detenida/);
        expect(error.message).toContain(`(categorías ${c1}, ${c2})`);
        expect(error.message).toContain(`7700123LP (clientes ${k1}, ${k2})`);
        expect(error.message).toContain(`piso ${piso}, mesa 901 (mesas ${m1}, ${m2})`);
        // Nada cambió: ni los índices ni los CI
        expect(await indices()).toEqual([]);
        expect(await ciDe(k2)).toBe('7700123 lp ');
    });

    afterAll(async () => {
        // Se corrigen como lo haría el admin: renombrar, cambiar el CI y borrar la mesa que sobra
        await sequelize.query("UPDATE categoria SET nombre = 'Clásicos 2' WHERE id = :id", {
            replacements: { id: creados.categorias[1] }
        });
        await sequelize.query("UPDATE cliente SET ci = '7700999LP' WHERE id = :id", {
            replacements: { id: creados.clientes[1] }
        });
        await sequelize.query('UPDATE mesa SET "deletedAt" = now() WHERE id = :id', {
            replacements: { id: creados.mesas[1] }
        });
    });
});

test('up normaliza los CI, crea los índices y no pierde filas; los borrados y el otro tipo no cuentan', async () => {
    // No son duplicados: otro tipo, filas borradas, otro piso
    await categoria('Clásicos', 'PRODUCTO');
    await categoria('Clásicos', 'JUEGO', true);
    const conEspacios = await cliente('Con espacios', ' 7700200 lp');
    const vacio = await cliente('CI vacío', '   ');
    const borrado = await cliente('Borrado', '7700200LP', true);
    await mesa(902, piso);
    await mesa(902, otroPiso);
    await mesa(902, piso, true);
    const antes = [await contar('categoria'), await contar('cliente'), await contar('mesa')];

    await migracion.up(qi, Sequelize);

    expect(await indices()).toEqual(INDICES);
    expect([await contar('categoria'), await contar('cliente'), await contar('mesa')]).toEqual(antes);
    expect(await ciDe(conEspacios)).toBe('7700200LP');
    expect(await ciDe(vacio)).toBeNull();
    expect(await ciDe(borrado)).toBe('7700200LP');
});

test('con la migración arriba, la base rechaza los duplicados aunque no pasen por los servicios', async () => {
    const violaElIndice = (promesa, indice) =>
        expect(promesa).rejects.toMatchObject({
            name: 'SequelizeUniqueConstraintError',
            parent: { constraint: indice }
        });

    await violaElIndice(categoria(' CLÁSICOS', 'PRODUCTO'), 'categoria_nombre_unico');
    // El índice está sobre el CI normalizado: un CI escrito a mano sin normalizar también choca
    await violaElIndice(cliente('A mano', '7700200lp '), 'cliente_ci_unico');
    await violaElIndice(mesa(902, otroPiso), 'mesa_numero_por_piso');
});
