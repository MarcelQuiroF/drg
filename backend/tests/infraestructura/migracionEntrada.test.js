'use strict';

// Migración de la entrada por persona (#231) con datos, no solo en una base vacía: up → down → up sin
// perder órdenes ni préstamos, y down se niega con un mensaje claro (sin cambiar nada) si ya hay
// entradas u órdenes que empezaron en modo entrada. También comprueba las reglas que pone en la base.
// Jest corre los archivos de a uno (maxWorkers: 1), así que este archivo puede bajar y volver a subir
// la migración; la deja migrada.
const { Sequelize } = require('sequelize');
const { comoRol } = require('../soporte/api');
const { juego, mesaLibre } = require('../soporte/datos');
const { sequelize } = require('../../src/models');
const migracion = require('../../src/migrations/20261216110000-agregar-entrada-a-orden');

const qi = sequelize.getQueryInterface();
const filas = async (sql, replacements) => (await sequelize.query(sql, { replacements }))[0];
const existeColumna = async (tabla, columna) =>
    (
        await filas('SELECT 1 FROM information_schema.columns WHERE table_name = :tabla AND column_name = :columna', {
            tabla,
            columna
        })
    ).length === 1;
const juegoIdObligatorio = async () =>
    (
        await filas(
            "SELECT is_nullable FROM information_schema.columns WHERE table_name = 'contenedor_juego' AND column_name = 'juego_id'"
        )
    )[0].is_nullable === 'NO';

let admin;
let mesero;
let ordenConPrestamo;
let prestamosAntes;

async function configurarLocal(modo) {
    expect((await admin.put('/configuracion/cobro').send({ modo_cobro_juegos: modo })).status).toBe(200);
}

async function abrirOrden() {
    const mesa = await mesaLibre();
    const res = await mesero.post('/ordenes').send({ mesa_id: mesa.id });
    expect(res.status).toBe(201);
    return res.body.orden;
}

beforeAll(async () => {
    admin = await comoRol('ADMIN');
    mesero = await comoRol('MESERO');
    // Una orden por tamaño con un préstamo, como las que ya hay en el local
    ordenConPrestamo = await abrirOrden();
    const catan = await juego('Catan');
    expect(
        (await mesero.post('/ordenes-juegos').send({ orden_id: ordenConPrestamo.id, juego_id: catan.id, cantidad: 1 }))
            .status
    ).toBe(201);
    prestamosAntes = await filas(
        'SELECT id, orden_id, juego_id, cantidad, precio_unitario FROM contenedor_juego ORDER BY id'
    );
});

describe('Reglas en la base', () => {
    test('una entrada con juego, o un préstamo sin juego, no pasan el CHECK', async () => {
        const { id: juegoId } = await juego('Catan');
        const insertar = (tipo, juego_id) =>
            sequelize.query(
                `INSERT INTO contenedor_juego (orden_id, tipo, juego_id, hora_inicio, cantidad, precio_unitario, "createdAt", "updatedAt")
                 VALUES (:orden, :tipo, :juego_id, LOCALTIME, 1, 10, now(), now())`,
                { replacements: { orden: ordenConPrestamo.id, tipo, juego_id } }
            );
        await expect(insertar('ENTRADA', juegoId)).rejects.toThrow(/contenedor_juego_juego_segun_tipo/);
        await expect(insertar('PRESTAMO', null)).rejects.toThrow(/contenedor_juego_juego_segun_tipo/);
        // Un tipo que no existe choca con los dos CHECK; PostgreSQL nombra uno de ellos
        await expect(insertar('OTRO', null)).rejects.toThrow(/contenedor_juego_(tipo_valido|juego_segun_tipo)/);
    });

    test('dos entradas vivas en la misma orden no pasan el índice único', async () => {
        await configurarLocal('ENTRADA');
        const orden = await abrirOrden();
        const insertar = () =>
            sequelize.query(
                `INSERT INTO contenedor_juego (orden_id, tipo, hora_inicio, cantidad, precio_unitario, "createdAt", "updatedAt")
                 VALUES (:orden, 'ENTRADA', LOCALTIME, 1, 10, now(), now())`,
                { replacements: { orden: orden.id } }
            );
        await insertar();
        await expect(insertar()).rejects.toMatchObject({
            name: 'SequelizeUniqueConstraintError',
            parent: { constraint: 'contenedor_juego_una_entrada_por_orden' }
        });
        await sequelize.query('DELETE FROM contenedor_juego WHERE orden_id = :orden', {
            replacements: { orden: orden.id }
        });
        await sequelize.query('DELETE FROM orden WHERE id = :orden', { replacements: { orden: orden.id } });
        await configurarLocal('TAMANO');
    });

    test('una orden en modo ENTRADA sin precio, o con un modo que no existe, no pasan el CHECK', async () => {
        const actualizar = (sql) => sequelize.query(sql, { replacements: { orden: ordenConPrestamo.id } });
        await expect(actualizar("UPDATE orden SET modo_juegos = 'ENTRADA' WHERE id = :orden")).rejects.toThrow(
            /orden_entrada_con_precio/
        );
        await expect(actualizar("UPDATE orden SET modo_juegos = 'OTRO' WHERE id = :orden")).rejects.toThrow(
            /orden_modo_juegos_valido/
        );
    });
});

describe('down', () => {
    test('se niega si hay una orden que empezó en modo entrada, aunque no tenga entradas, y no cambia nada', async () => {
        await configurarLocal('ENTRADA');
        const orden = await abrirOrden();
        await expect(migracion.down(qi, Sequelize)).rejects.toThrow(/0 línea\(s\) de entrada y 1 orden\(es\)/);
        expect(await existeColumna('orden', 'modo_juegos')).toBe(true);

        // Con la entrada cargada y después quitada (borrado lógico), también
        expect((await mesero.put(`/ordenes/${orden.id}/entrada`).send({ personas: 2 })).status).toBe(200);
        expect((await mesero.put(`/ordenes/${orden.id}/entrada`).send({ personas: 0 })).status).toBe(200);
        await expect(migracion.down(qi, Sequelize)).rejects.toThrow(/1 línea\(s\) de entrada y 1 orden\(es\)/);
        expect(await existeColumna('contenedor_juego', 'tipo')).toBe(true);

        // Limpieza a mano para poder bajar: en el local esto sería decidir qué hacer con esas órdenes
        await sequelize.query('DELETE FROM contenedor_juego WHERE orden_id = :orden', {
            replacements: { orden: orden.id }
        });
        await sequelize.query('DELETE FROM orden WHERE id = :orden', { replacements: { orden: orden.id } });
        await configurarLocal('TAMANO');
    });

    test('sin entradas: quita las columnas, el CHECK y el índice, y juego_id vuelve a ser obligatorio sin perder préstamos', async () => {
        await migracion.down(qi, Sequelize);

        expect(await existeColumna('orden', 'modo_juegos')).toBe(false);
        expect(await existeColumna('orden', 'precio_entrada')).toBe(false);
        expect(await existeColumna('contenedor_juego', 'tipo')).toBe(false);
        expect(await juegoIdObligatorio()).toBe(true);
        expect(
            await filas('SELECT id, orden_id, juego_id, cantidad, precio_unitario FROM contenedor_juego ORDER BY id')
        ).toEqual(prestamosAntes);
        expect((await filas('SELECT id FROM orden WHERE id = :id', { id: ordenConPrestamo.id })).length).toBe(1);
    });
});

describe('up otra vez', () => {
    test('lo que ya existe queda en TAMANO y PRESTAMO, sin precio de entrada', async () => {
        await migracion.up(qi, Sequelize);

        expect(await juegoIdObligatorio()).toBe(false);
        const ordenes = await filas('SELECT DISTINCT modo_juegos, precio_entrada FROM orden');
        expect(ordenes).toEqual([{ modo_juegos: 'TAMANO', precio_entrada: null }]);
        const tipos = await filas('SELECT DISTINCT tipo FROM contenedor_juego');
        expect(tipos).toEqual([{ tipo: 'PRESTAMO' }]);
        expect(
            await filas('SELECT id, orden_id, juego_id, cantidad, precio_unitario FROM contenedor_juego ORDER BY id')
        ).toEqual(prestamosAntes);
    });

    test('después de up → down → up la API carga entradas', async () => {
        await configurarLocal('ENTRADA');
        const orden = await abrirOrden();
        const res = await mesero.put(`/ordenes/${orden.id}/entrada`).send({ personas: 3 });
        expect(res.status).toBe(200);
        expect(res.body.total).toBe(30);
    });
});
