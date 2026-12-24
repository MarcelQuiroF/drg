'use strict';

// Migración de #158 (ADR-007, paso 4) con datos: borra juego.precio sin perder juegos, tamaños ni lo ya
// cobrado, y se detiene si algún precio se perdería. Baja y vuelve a subir sobre la base de pruebas, que
// queda migrada, como estaba.
const { Sequelize } = require('sequelize');
const { comoRol } = require('../soporte/api');
const { juego, mesaLibre } = require('../soporte/datos');
const { sequelize } = require('../../src/models');
const quitarPrecio = require('../../src/migrations/20261224150000-quitar-precio-de-juego');

const qi = sequelize.getQueryInterface();
const filas = async (sql, replacements) => (await sequelize.query(sql, { replacements }))[0];

const columnaPrecio = async () =>
    (
        await filas(
            `SELECT data_type, is_nullable, numeric_precision, numeric_scale FROM information_schema.columns
             WHERE table_name = 'juego' AND column_name = 'precio'`
        )
    )[0];
// Todo lo del juego menos la columna que va y viene
const juegos = () => filas(`SELECT to_jsonb(j) - 'precio' AS fila FROM juego j ORDER BY id`);
const cobrados = () => filas('SELECT id, juego_id, precio_unitario FROM contenedor_juego ORDER BY id');
const preciosPropios = async () =>
    Object.fromEntries(
        (await filas('SELECT nombre, precio FROM juego ORDER BY id')).map((j) => [
            j.nombre,
            j.precio === null ? null : Number(j.precio)
        ])
    );

let juegosAntes;
let cobradosAntes;

beforeAll(async () => {
    // Un préstamo ya cobrado a 25 (Catan), y juegos en todos los estados: desactivado, borrado y sin tamaño
    const mesero = await comoRol('MESERO');
    const orden = (await mesero.post('/ordenes').send({ mesa_id: (await mesaLibre()).id })).body.orden;
    const catan = await juego('Catan');
    const prestamo = await mesero.post('/ordenes-juegos').send({ orden_id: orden.id, juego_id: catan.id, cantidad: 1 });
    expect(prestamo.status).toBe(201);

    await sequelize.query(
        `INSERT INTO juego (nombre, tamano_id, jugadores_min, jugadores_max, tiempo_partida, activado, "createdAt", "updatedAt", "deletedAt")
         VALUES ('Desactivado', :tamano, 2, 4, 30, false, now(), now(), NULL),
                ('Borrado', :tamano, 2, 4, 30, true, now(), now(), now()),
                ('Del catálogo inicial', NULL, 2, 4, 30, true, now(), now(), NULL)`,
        { replacements: { tamano: catan.tamano_id } }
    );
    // El admin sube el precio del tamaño después de prestarlo
    await sequelize.query('UPDATE tamano_juego SET precio = 27.50 WHERE id = :id', {
        replacements: { id: catan.tamano_id }
    });
    juegosAntes = await juegos();
    cobradosAntes = await cobrados();
    expect(cobradosAntes).toHaveLength(1);
    expect(Number(cobradosAntes[0].precio_unitario)).toBe(25);
});

test('con todas las migraciones aplicadas, juego no tiene precio y admite un juego sin tamaño (P-36)', async () => {
    expect(await columnaPrecio()).toBeUndefined();
    expect(
        await filas(`SELECT id FROM juego WHERE nombre = 'Del catálogo inicial' AND tamano_id IS NULL`)
    ).toHaveLength(1);
});

test('down devuelve la columna con el precio actual del tamaño, y NULL si el juego no tiene tamaño', async () => {
    await quitarPrecio.down(qi, Sequelize);

    // Como la dejó #37: numeric(10,2) y opcional
    expect(await columnaPrecio()).toEqual({
        data_type: 'numeric',
        is_nullable: 'YES',
        numeric_precision: 10,
        numeric_scale: 2
    });
    expect(await preciosPropios()).toEqual({
        Catan: 27.5,
        'Exploding Kittens': 10,
        Desactivado: 27.5,
        Borrado: 27.5,
        'Del catálogo inicial': null
    });
    expect(await juegos()).toEqual(juegosAntes);
    expect(await cobrados()).toEqual(cobradosAntes);
});

test('up se detiene, dice cuáles son y no cambia nada si un juego tiene precio pero no tamaño', async () => {
    const conPrecio = await preciosPropios();
    await sequelize.query(`UPDATE juego SET tamano_id = NULL WHERE nombre IN ('Desactivado', 'Borrado')`);

    // El desactivado y el borrado también cuentan; el que nunca tuvo precio no
    const error = await quitarPrecio.up(qi, Sequelize).catch((e) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toMatch(/2 juego\(s\) tienen precio pero no tamaño/);
    expect(error.message).toMatch(/"Desactivado" \(27\.50 Bs\); \d+ "Borrado" \(27\.50 Bs, borrado\)/);
    expect(error.message).not.toMatch(/Del catálogo inicial|Catan/);

    expect(await columnaPrecio()).toBeDefined();
    expect(await preciosPropios()).toEqual(conPrecio);
});

test('con el tamaño asignado, up borra la columna sin perder juegos ni lo cobrado', async () => {
    await sequelize.query(
        `UPDATE juego SET tamano_id = (SELECT tamano_id FROM juego WHERE nombre = 'Catan')
         WHERE nombre IN ('Desactivado', 'Borrado')`
    );
    await quitarPrecio.up(qi, Sequelize);

    expect(await columnaPrecio()).toBeUndefined();
    expect(await juegos()).toEqual(juegosAntes);
    expect(await cobrados()).toEqual(cobradosAntes);
});
