'use strict';

// Migración de las Dragomonedas (#164; plan de puntos v2, §12, prueba 13) con datos, no solo en una
// base vacía: up → down → up sin perder clientes, y se detiene con un mensaje claro si hay teléfonos
// repetidos o inválidos (sin cambiar nada). Jest corre los archivos de a uno (maxWorkers: 1), así que
// este archivo puede bajar y volver a subir la migración; la deja migrada, como estaba.
const { randomUUID } = require('crypto');
const { Sequelize } = require('sequelize');
const { comoRol } = require('../soporte/api');
const { sequelize } = require('../../src/models');
const migracion = require('../../src/migrations/20261210100000-agregar-puntos-a-cliente');
// #249: el canje cambia operacion_puntos. Para bajar esta migración primero se baja la del canje, y
// después de subirla se vuelve a subir, así el archivo deja la base como la encontró.
const canje = require('../../src/migrations/20261216140000-agregar-canje-de-puntos');
// #382: el valor de la Dragomoneda agrega una clave `puntos_` y cambia el tope; también se baja antes.
const valorDeDragomoneda = require('../../src/migrations/20261224130000-fijar-valor-de-dragomoneda');

const qi = sequelize.getQueryInterface();
const bajarPosteriores = async () => {
    await valorDeDragomoneda.down(qi);
    await canje.down(qi, Sequelize);
};
const subirPosteriores = async () => {
    await canje.up(qi, Sequelize);
    await valorDeDragomoneda.up(qi);
};
const filas = async (sql, replacements) => (await sequelize.query(sql, { replacements }))[0];
const existeTabla = async (tabla) =>
    (await filas('SELECT 1 FROM information_schema.tables WHERE table_name = :tabla', { tabla })).length === 1;
const existeColumna = async (tabla, columna) =>
    (
        await filas('SELECT 1 FROM information_schema.columns WHERE table_name = :tabla AND column_name = :columna', {
            tabla,
            columna
        })
    ).length === 1;
const nombreObligatorio = async () =>
    (
        await filas(
            "SELECT is_nullable FROM information_schema.columns WHERE table_name = 'cliente' AND column_name = 'nombre'"
        )
    )[0].is_nullable === 'NO';
const clavesDePuntos = async () =>
    (await filas("SELECT clave FROM configuracion WHERE clave LIKE 'puntos_%' ORDER BY clave")).map((c) => c.clave);
const telefonos = async () =>
    Object.fromEntries(
        (await filas('SELECT nombre, telefono FROM cliente WHERE nombre IS NOT NULL ORDER BY id')).map((c) => [
            c.nombre,
            c.telefono
        ])
    );
const insertarCliente = (nombre, telefono, borrado = false) =>
    sequelize.query(
        `INSERT INTO cliente (nombre, telefono, "createdAt", "updatedAt", "deletedAt")
         VALUES (:nombre, :telefono, now(), now(), ${borrado ? 'now()' : 'NULL'})`,
        { replacements: { nombre, telefono } }
    );

let clientesAntes;

beforeAll(async () => {
    // Un cliente de la caja (sin nombre, con puntos) y uno de reservas
    const admin = await comoRol('ADMIN');
    const ajuste = await admin
        .post('/puntos/ajustes')
        .send({ clave: randomUUID(), telefono: '73000001', puntos: 5, motivo: 'Prueba de la migración' });
    expect(ajuste.status).toBe(201);
    expect((await admin.post('/clientes').send({ nombre: 'Reserva', telefono: '73000002' })).status).toBe(201);
    clientesAntes = Number((await filas('SELECT count(*) AS n FROM cliente'))[0].n);
});

test('down se detiene con un mensaje si hay clientes sin nombre, y no cambia nada', async () => {
    await bajarPosteriores();
    await expect(migracion.down(qi, Sequelize)).rejects.toThrow(/clientes sin nombre/);
    expect(await existeTabla('movimiento_puntos')).toBe(true);
    expect(await existeColumna('cliente', 'puntos')).toBe(true);
    await subirPosteriores();
});

test('down con todos los clientes con nombre: quita las tablas y la columna, y no borra clientes', async () => {
    await sequelize.query("UPDATE cliente SET nombre = 'Cliente de la caja' WHERE nombre IS NULL");
    await bajarPosteriores();
    await migracion.down(qi, Sequelize);
    expect(await existeTabla('movimiento_puntos')).toBe(false);
    expect(await existeTabla('operacion_puntos')).toBe(false);
    expect(await existeColumna('cliente', 'puntos')).toBe(false);
    expect(await nombreObligatorio()).toBe(true);
    expect(await clavesDePuntos()).toEqual([]);
    expect(Number((await filas('SELECT count(*) AS n FROM cliente'))[0].n)).toBe(clientesAntes);
});

test('up normaliza los teléfonos que ya existen y no pierde clientes', async () => {
    // Como se escribían antes de #164
    await insertarCliente('Con prefijo', '+591 7300-0003');
    await insertarCliente('Con 00591', '00591 63000004');
    await insertarCliente('Fijo con paréntesis', '(4) 466.1234');
    await insertarCliente('Vacío', '   ');
    await insertarCliente('Extranjero', '+54 9 11 2345 6789');
    // Un borrado con el mismo número que otro vigente no impide la migración
    await insertarCliente('Borrado repetido', '73000002', true);

    await migracion.up(qi, Sequelize);

    expect(await telefonos()).toMatchObject({
        Reserva: '73000002',
        'Con prefijo': '73000003',
        'Con 00591': '63000004',
        'Fijo con paréntesis': '44661234',
        Vacío: null,
        Extranjero: '5491123456789',
        'Borrado repetido': '73000002'
    });
    expect(await existeTabla('movimiento_puntos')).toBe(true);
    expect(await nombreObligatorio()).toBe(false);
    expect(await clavesDePuntos()).toEqual([
        'puntos_carga_masiva_cajero',
        'puntos_max_numeros',
        'puntos_max_por_numero'
    ]);
    // Desde #230 la columna es texto (y la clave queda como ENTERO por el valor por defecto de tipo)
    expect((await filas("SELECT valor FROM configuracion WHERE clave = 'puntos_max_por_numero'"))[0].valor).toBe('100');
    expect(Number((await filas('SELECT count(*) AS n FROM cliente'))[0].n)).toBe(clientesAntes + 6);
    // El historial empieza de cero: el saldo vuelve a 0 (down borró los movimientos, y así lo dice el PR)
    expect(Number((await filas('SELECT sum(puntos) AS s FROM cliente'))[0].s)).toBe(0);
    await subirPosteriores();
});

describe('up se detiene con un mensaje claro y no cambia nada', () => {
    beforeEach(async () => {
        await sequelize.query("UPDATE cliente SET nombre = 'Cliente de la caja' WHERE nombre IS NULL");
        await bajarPosteriores();
        await migracion.down(qi, Sequelize);
    });

    afterEach(async () => {
        await sequelize.query("DELETE FROM cliente WHERE nombre LIKE 'Choca %'");
        await migracion.up(qi, Sequelize);
        await subirPosteriores();
    });

    test('si dos clientes vigentes quedan con el mismo teléfono', async () => {
        await insertarCliente('Choca A', '73000009');
        await insertarCliente('Choca B', '+591 7300 0009');
        await expect(migracion.up(qi, Sequelize)).rejects.toThrow(/mismo teléfono: 73000009 \(clientes \d+, \d+\)/);
        expect(await existeColumna('cliente', 'puntos')).toBe(false);
        expect((await telefonos())['Choca B']).toBe('+591 7300 0009');
    });

    test('si un teléfono no es un número de 7 a 15 dígitos', async () => {
        await insertarCliente('Choca letras', 'llamar a casa');
        await expect(migracion.up(qi, Sequelize)).rejects.toThrow(/no es un número de 7 a 15 dígitos.*llamar a casa/);
        expect(await existeColumna('cliente', 'puntos')).toBe(false);
    });
});

test('la base impide un saldo negativo y dos clientes vigentes con el mismo número', async () => {
    await expect(sequelize.query("UPDATE cliente SET puntos = -1 WHERE telefono = '73000003'")).rejects.toThrow(
        /cliente_puntos_no_negativos/
    );
    await expect(insertarCliente('Otro', '73000003')).rejects.toMatchObject({
        parent: { constraint: 'cliente_telefono_unico' }
    });
    await expect(insertarCliente('Formato', '+59173000099')).rejects.toThrow(/cliente_telefono_formato/);
});
