'use strict';

// Migración del descuento por ítem (#248) con datos, no solo en una base vacía: up → down → up sin
// perder descuentos generales ni cambiar totales, y down se niega con un mensaje claro (sin cambiar
// nada) si hay descuentos por ítem vigentes. También comprueba las reglas que pone en la base.
// Jest corre los archivos de a uno (maxWorkers: 1), así que este archivo puede bajar y volver a subir
// la migración; la deja migrada.
const crypto = require('crypto');
const { Sequelize } = require('sequelize');
const { comoRol } = require('../soporte/api');
const { producto, juego, mesaLibre } = require('../soporte/datos');
const { sequelize } = require('../../src/models');
const migracion = require('../../src/migrations/20261216120000-agregar-descuento-por-item');

const qi = sequelize.getQueryInterface();
const filas = async (sql, replacements) => (await sequelize.query(sql, { replacements }))[0];
const existeColumna = async (columna) =>
    (
        await filas(
            "SELECT 1 FROM information_schema.columns WHERE table_name = 'descuento' AND column_name = :columna",
            { columna }
        )
    ).length === 1;
const descuentosYTotales = () =>
    filas(
        `SELECT d.id, d.monto, d.porcentaje, d.comentario, d."deletedAt", o.id AS orden, o.total
         FROM descuento d JOIN orden_descuento od ON od.descuento_id = d.id JOIN orden o ON o.id = od.orden_id
         ORDER BY d.id`
    );

let mesero;
let orden;
let lineas;
let antes;

beforeAll(async () => {
    mesero = await comoRol('MESERO');
    // Una orden de 61 (2 Cappuccino + Catan) con un descuento general, como las que ya hay en el local
    const mesa = await mesaLibre();
    orden = (await mesero.post('/ordenes').send({ mesa_id: mesa.id })).body.orden;
    const cap = await mesero
        .post('/ordenes-productos')
        .send({ orden_id: orden.id, producto_id: (await producto('Cappuccino')).id, cantidad: 2 });
    const catan = await mesero
        .post('/ordenes-juegos')
        .send({ orden_id: orden.id, juego_id: (await juego('Catan')).id, cantidad: 1 });
    lineas = { cap: cap.body.id, catan: catan.body.id };
    expect(
        (await mesero.post(`/ordenes/${orden.id}/descuento`).send({ porcentaje: 10, comentario: 'General' })).status
    ).toBe(200);
});

describe('Reglas en la base', () => {
    const insertar = (columnas) =>
        sequelize.query(
            `INSERT INTO descuento (porcentaje, monto, comentario, contenedor_producto_id, contenedor_juego_id,
                                    clave, huella, "createdAt", "updatedAt")
             VALUES (0, 1, 'x', :producto, :juego, :clave, :huella, now(), now())`,
            { replacements: { producto: null, juego: null, clave: null, huella: null, ...columnas } }
        );

    test('un descuento de un producto y un juego a la vez no pasa el CHECK descuento_un_item', async () => {
        await expect(insertar({ producto: lineas.cap, juego: lineas.catan })).rejects.toThrow(/descuento_un_item/);
    });

    test('la clave sin huella (o al revés) no pasa el CHECK; dos descuentos con la misma clave, el UNIQUE', async () => {
        const clave = crypto.randomUUID();
        await expect(insertar({ clave })).rejects.toThrow(/descuento_clave_con_huella/);
        await expect(insertar({ huella: 'a'.repeat(64) })).rejects.toThrow(/descuento_clave_con_huella/);
        await insertar({ clave, huella: 'a'.repeat(64) });
        await expect(insertar({ clave, huella: 'b'.repeat(64) })).rejects.toMatchObject({
            name: 'SequelizeUniqueConstraintError',
            parent: { constraint: 'descuento_clave_unica' }
        });
        await sequelize.query('DELETE FROM descuento WHERE clave = :clave', { replacements: { clave } });
    });

    test('una línea con un descuento propio no se borra a mano (FK RESTRICT)', async () => {
        const transaction = await sequelize.transaction();
        try {
            const opciones = { replacements: { juego: lineas.catan }, transaction };
            await sequelize.query(
                `INSERT INTO descuento (porcentaje, monto, comentario, contenedor_juego_id, "createdAt", "updatedAt")
                 VALUES (0, 1, 'x', :juego, now(), now())`,
                opciones
            );
            // RESTRICT devuelve 23503 o, desde PostgreSQL 18, 23001.
            await expect(
                sequelize.query('DELETE FROM contenedor_juego WHERE id = :juego', opciones)
            ).rejects.toMatchObject({ parent: { code: expect.stringMatching(/^(23503|23001)$/) } });
        } finally {
            await transaction.rollback();
        }
    });
});

describe('down', () => {
    test('se niega si hay un descuento por ítem vigente, y no cambia nada', async () => {
        const res = await mesero
            .post(`/ordenes/${orden.id}/descuento`)
            .send({ monto: 5, comentario: 'Del juego', item: { tipo: 'juego', id: lineas.catan } });
        expect(res.status).toBe(200);
        await expect(migracion.down(qi, Sequelize)).rejects.toThrow(/1 descuento\(s\) por ítem vigentes/);
        expect(await existeColumna('contenedor_juego_id')).toBe(true);

        // Quitado (borrado lógico) ya no cuenta en ningún total: deja bajar
        expect((await mesero.delete(`/ordenes/${orden.id}/descuento/${res.body.descuento.id}`)).status).toBe(200);
        antes = await descuentosYTotales();
    });

    test('sin descuentos por ítem vigentes: quita las columnas sin perder descuentos ni cambiar totales', async () => {
        await migracion.down(qi, Sequelize);

        for (const columna of ['contenedor_producto_id', 'contenedor_juego_id', 'clave', 'huella']) {
            expect(await existeColumna(columna)).toBe(false);
        }
        expect(await descuentosYTotales()).toEqual(antes);
    });
});

describe('up otra vez', () => {
    test('lo que ya existe queda como descuento general, sin clave', async () => {
        await migracion.up(qi, Sequelize);

        expect(await descuentosYTotales()).toEqual(antes);
        const [{ conItem, conClave }] = await filas(
            `SELECT COUNT(*) FILTER (WHERE contenedor_producto_id IS NOT NULL OR contenedor_juego_id IS NOT NULL)::int
                        AS "conItem",
                    COUNT(clave)::int AS "conClave"
             FROM descuento`
        );
        expect({ conItem, conClave }).toEqual({ conItem: 0, conClave: 0 });
    });

    test('después de up → down → up la API aplica descuentos por ítem con clave', async () => {
        const res = await mesero.post(`/ordenes/${orden.id}/descuento`).send({
            monto: 5,
            comentario: 'Otra vez',
            item: { tipo: 'producto', id: lineas.cap },
            clave: crypto.randomUUID()
        });
        expect(res.status).toBe(200);
        // 61 − 5 = 56 de neto; 10 % general → 50.40
        expect(Number((await filas('SELECT total FROM orden WHERE id = :id', { id: orden.id }))[0].total)).toBe(50.4);
    });
});
