'use strict';

// Migraciones de #37 (ADR-007, pasos 1 y 2) con datos, no solo en una base vacía: up → down → up sin
// perder precios ni filas. Jest corre los archivos de a uno (maxWorkers: 1), así que este archivo
// puede bajar y volver a subir las dos migraciones sobre la base de pruebas; la deja migrada, como
// estaba, y el archivo siguiente la vuelve a sembrar.
const { Sequelize } = require('sequelize');
const { comoRol } = require('../soporte/api');
const { juego, mesaLibre } = require('../soporte/datos');
const { Juego, sequelize } = require('../../src/models');
const crearTamano = require('../../src/migrations/20261208130000-crear-tamano-juego');
const pasarPrecios = require('../../src/migrations/20261208140000-pasar-precios-de-juegos-a-tamanos');
const quitarPrecio = require('../../src/migrations/20261224150000-quitar-precio-de-juego');

const qi = sequelize.getQueryInterface();
const filas = async (sql, replacements) => (await sequelize.query(sql, { replacements }))[0];

// Precio de cada juego (también los borrados) según el esquema de ese momento
const preciosViejos = async () =>
    Object.fromEntries(
        (await filas('SELECT nombre, precio FROM juego ORDER BY id')).map((j) => [j.nombre, Number(j.precio)])
    );
const preciosPorTamano = async () =>
    Object.fromEntries(
        (
            await filas(
                'SELECT j.nombre, t.precio FROM juego j LEFT JOIN tamano_juego t ON t.id = j.tamano_id ORDER BY j.id'
            )
        ).map((j) => [j.nombre, j.precio === null ? null : Number(j.precio)])
    );
const preciosCobrados = async () =>
    (await filas('SELECT id, precio_unitario FROM contenedor_juego ORDER BY id')).map((c) => [
        c.id,
        Number(c.precio_unitario)
    ]);
const precioEsObligatorio = async () =>
    (
        await filas(
            "SELECT is_nullable FROM information_schema.columns WHERE table_name = 'juego' AND column_name = 'precio'"
        )
    )[0].is_nullable === 'NO';

let cobradosAntes;

beforeAll(async () => {
    // Un préstamo ya cobrado a 25 (Catan): la migración no tiene que tocar su precio_unitario (#22)
    const mesero = await comoRol('MESERO');
    const orden = (await mesero.post('/ordenes').send({ mesa_id: (await mesaLibre()).id })).body.orden;
    const catan = await juego('Catan');
    const prestamo = await mesero.post('/ordenes-juegos').send({ orden_id: orden.id, juego_id: catan.id, cantidad: 1 });
    expect(prestamo.status).toBe(201);
    cobradosAntes = await preciosCobrados();
    expect(cobradosAntes).toEqual([[prestamo.body.id, 25]]);
    // #158 borró juego.precio: se baja primero, como haría db:migrate:undo, y la última prueba la vuelve a subir
    await quitarPrecio.down(qi, Sequelize);
});

test('down de las dos migraciones devuelve a cada juego del seed el precio de su tamaño', async () => {
    await pasarPrecios.down(qi, Sequelize);
    expect(await precioEsObligatorio()).toBe(true);
    expect(await preciosViejos()).toEqual({ Catan: 25, 'Exploding Kittens': 10 });
    await crearTamano.down(qi, Sequelize);
    expect(await filas("SELECT 1 FROM information_schema.tables WHERE table_name = 'tamano_juego'")).toHaveLength(0);
});

test('up crea un tamaño por precio distinto (también de los juegos borrados) y asigna todos', async () => {
    // Datos como los del local antes de #37: juegos a 10, 15, 15 y 25, y uno borrado a 12.50
    await sequelize.query(
        `INSERT INTO juego (nombre, precio, jugadores_min, jugadores_max, tiempo_partida, activado, "createdAt", "updatedAt", "deletedAt")
         VALUES ('Dixit', 15, 3, 6, 30, true, now(), now(), NULL),
                ('Azul', 15, 2, 4, 45, true, now(), now(), NULL),
                ('Uno', 10, 2, 8, 20, false, now(), now(), NULL),
                ('Borrado', 12.50, 2, 4, 30, true, now(), now(), now())`
    );
    const antes = await preciosViejos();

    await crearTamano.up(qi, Sequelize);
    await pasarPrecios.up(qi, Sequelize);

    const tamanos = await filas('SELECT nombre, precio, color, activo FROM tamano_juego ORDER BY precio');
    expect(tamanos.map((t) => [t.nombre, Number(t.precio), t.color, t.activo])).toEqual([
        ['Tamaño 10 Bs', 10, '#9E9E9E', true],
        ['Tamaño 12.50 Bs', 12.5, '#9E9E9E', true],
        ['Tamaño 15 Bs', 15, '#9E9E9E', true],
        ['Tamaño 25 Bs', 25, '#9E9E9E', true]
    ]);
    // Cada juego, también el borrado, cuesta lo mismo que antes: ahora desde su tamaño
    expect(await preciosPorTamano()).toEqual(antes);
    expect(await precioEsObligatorio()).toBe(false);
    expect(await preciosCobrados()).toEqual(cobradosAntes);
});

test('down con tamaños editados por el admin deja en juego.precio el precio actual de cada tamaño', async () => {
    // El admin renombra y sube el de 15, y crea un juego nuevo (sin juego.precio, solo tamaño)
    await sequelize.query(
        "UPDATE tamano_juego SET nombre = 'Mediano', precio = 18, color = '#1E88E5' WHERE nombre = 'Tamaño 15 Bs'"
    );
    const [[mediano]] = await sequelize.query("SELECT id FROM tamano_juego WHERE nombre = 'Mediano'");
    await Juego.create({
        nombre: 'Nuevo',
        tamano_id: mediano.id,
        jugadores_min: 2,
        jugadores_max: 4,
        tiempo_partida: 30
    });
    const total = Number((await filas('SELECT COUNT(*) AS n FROM juego'))[0].n);

    await pasarPrecios.down(qi, Sequelize);

    expect(await preciosViejos()).toEqual({
        Catan: 25,
        'Exploding Kittens': 10,
        Dixit: 18,
        Azul: 18,
        Uno: 10,
        Borrado: 12.5,
        Nuevo: 18
    });
    expect(await precioEsObligatorio()).toBe(true);
    expect(await filas('SELECT id FROM tamano_juego')).toHaveLength(0);
    expect(await filas('SELECT id FROM juego WHERE tamano_id IS NOT NULL')).toHaveLength(0);
    expect(Number((await filas('SELECT COUNT(*) AS n FROM juego'))[0].n)).toBe(total);
    expect(await preciosCobrados()).toEqual(cobradosAntes);
});

test('up otra vez no pierde filas ni precios', async () => {
    const antes = await preciosViejos();
    await pasarPrecios.up(qi, Sequelize);
    expect(await preciosPorTamano()).toEqual(antes);
    expect(await filas('SELECT id FROM juego WHERE tamano_id IS NULL')).toHaveLength(0);
    expect((await filas('SELECT nombre FROM tamano_juego ORDER BY precio')).map((t) => t.nombre)).toEqual([
        'Tamaño 10 Bs',
        'Tamaño 12.50 Bs',
        'Tamaño 18 Bs',
        'Tamaño 25 Bs'
    ]);
    expect(await preciosCobrados()).toEqual(cobradosAntes);
});

test('down falla y no cambia nada si un juego quedó sin precio ni tamaño', async () => {
    // Un juego creado después de #37 no tiene juego.precio; si además pierde el tamaño, no hay precio que copiar
    const [[mediano]] = await sequelize.query("SELECT id FROM tamano_juego WHERE nombre = 'Tamaño 18 Bs'");
    const huerfano = await Juego.create({
        nombre: 'Sin precio',
        tamano_id: mediano.id,
        jugadores_min: 2,
        jugadores_max: 4,
        tiempo_partida: 30
    });
    await sequelize.query('UPDATE juego SET tamano_id = NULL WHERE id = :id', { replacements: { id: huerfano.id } });
    await expect(pasarPrecios.down(qi, Sequelize)).rejects.toThrow();
    // La transacción se deshizo entera: los tamaños y las asignaciones siguen
    expect(await filas('SELECT id FROM tamano_juego')).toHaveLength(4);
    expect(await precioEsObligatorio()).toBe(false);
});

test('la base queda migrada, como estaba: #158 vuelve a borrar juego.precio', async () => {
    await quitarPrecio.up(qi, Sequelize);
    expect(
        await filas("SELECT 1 FROM information_schema.columns WHERE table_name = 'juego' AND column_name = 'precio'")
    ).toHaveLength(0);
});
