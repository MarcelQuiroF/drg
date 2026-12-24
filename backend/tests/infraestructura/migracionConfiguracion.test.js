'use strict';

// Migración de la configuración tipada (#230) con datos, no solo en una base vacía: up → down → up sin
// perder los valores que el local ya cambió, y se detiene con un mensaje claro (sin cambiar nada) si
// hay un valor negativo al subir o una clave no entera al bajar. Jest corre los archivos de a uno
// (maxWorkers: 1), así que este archivo puede bajar y volver a subir la migración; la deja migrada.
const { Sequelize } = require('sequelize');
const { comoRol } = require('../soporte/api');
const { sequelize } = require('../../src/models');
const migracion = require('../../src/migrations/20261216100000-tipar-configuracion');
const avisoDeComida = require('../../src/migrations/20261224100000-agregar-aviso-de-comida-sin-entregar');
const valorDeDragomoneda = require('../../src/migrations/20261224130000-fijar-valor-de-dragomoneda');

const qi = sequelize.getQueryInterface();
const filas = async (sql, replacements) => (await sequelize.query(sql, { replacements }))[0];
const existeTabla = async (tabla) =>
    (await filas('SELECT 1 FROM information_schema.tables WHERE table_name = :tabla', { tabla })).length === 1;
const tipoDeColumna = async (columna) =>
    (
        await filas(
            "SELECT data_type FROM information_schema.columns WHERE table_name = 'configuracion' AND column_name = :columna",
            { columna }
        )
    )[0]?.data_type ?? null;
const valores = async () =>
    Object.fromEntries(
        (await filas('SELECT clave, valor FROM configuracion ORDER BY clave')).map((f) => [f.clave, f.valor])
    );

beforeAll(async () => {
    // Las migraciones se deshacen de la más nueva a la más vieja: la del valor de la Dragomoneda (#382) agrega
    // una clave de dinero y la del aviso (#346), una de texto
    await valorDeDragomoneda.down(qi);
    await avisoDeComida.down(qi);
    // El local ya cambió valores y hay historial
    const admin = await comoRol('ADMIN');
    expect(
        (await admin.put('/configuracion').send({ configuraciones: [{ clave: 'ventana_bloqueo', valor: 90 }] })).status
    ).toBe(200);
    expect((await admin.put('/configuracion/cobro').send({ precio_entrada: 12.5 })).status).toBe(200);
    expect(Number((await filas('SELECT count(*) AS n FROM configuracion_cambio'))[0].n)).toBe(2);
});

test('down se niega si hay otra clave que no es entera, y no cambia nada', async () => {
    await sequelize.query(
        `INSERT INTO configuracion (clave, tipo, valor, "createdAt", "updatedAt")
         VALUES ('otra_de_dinero', 'DINERO', '1.00', now(), now())`
    );
    await expect(migracion.down(qi, Sequelize)).rejects.toThrow(/otra_de_dinero/);
    expect(await existeTabla('configuracion_cambio')).toBe(true);
    expect(await tipoDeColumna('valor')).toBe('text');
    expect((await valores()).precio_entrada).toBe('12.50');
    await sequelize.query("DELETE FROM configuracion WHERE clave = 'otra_de_dinero'");
});

test('down: borra el historial y las dos claves nuevas, y vuelve valor a entero sin perder lo que cambió el local', async () => {
    const antes = await valores();
    await migracion.down(qi, Sequelize);

    expect(await existeTabla('configuracion_cambio')).toBe(false);
    expect(await tipoDeColumna('valor')).toBe('integer');
    expect(await tipoDeColumna('tipo')).toBeNull();
    const despues = await valores();
    expect(despues.modo_cobro_juegos).toBeUndefined();
    expect(despues.precio_entrada).toBeUndefined();
    // Las demás claves siguen, con su valor (ahora entero)
    for (const clave of Object.keys(despues)) expect(despues[clave]).toBe(Number(antes[clave]));
    expect(despues.ventana_bloqueo).toBe(90);
});

test('up se niega con un valor negativo (no pasaría el CHECK) y no cambia nada', async () => {
    await sequelize.query("UPDATE configuracion SET valor = -5 WHERE clave = 'ventana_llegada'");
    await expect(migracion.up(qi, Sequelize)).rejects.toThrow(/valores negativos \(ventana_llegada = -5\)/);
    expect(await tipoDeColumna('valor')).toBe('integer');
    expect(await existeTabla('configuracion_cambio')).toBe(false);
    await sequelize.query("UPDATE configuracion SET valor = 30 WHERE clave = 'ventana_llegada'");
});

test('up: tipa las claves, inserta las nuevas sin pisar las que ya existen y crea el historial vacío', async () => {
    // Una base de producción sin seed podía no tener las claves de reservas: up las inserta
    await sequelize.query("DELETE FROM configuracion WHERE clave = 'minutos_tolerancia'");
    await migracion.up(qi, Sequelize);

    expect(await tipoDeColumna('valor')).toBe('text');
    expect(await existeTabla('configuracion_cambio')).toBe(true);
    expect(Number((await filas('SELECT count(*) AS n FROM configuracion_cambio'))[0].n)).toBe(0);
    const despues = await valores();
    expect(despues).toMatchObject({
        ventana_bloqueo: '90', // la que cambió el local no se pisa
        ventana_llegada: '30',
        minutos_tolerancia: '30', // RN-02, no 20
        modo_cobro_juegos: 'TAMANO', // D8: al desplegar no cambia cómo se cobra
        precio_entrada: '10.00',
        puntos_max_numeros: '10'
    });
    const tipos = Object.fromEntries(
        (await filas('SELECT clave, tipo FROM configuracion')).map((f) => [f.clave, f.tipo])
    );
    expect(tipos).toMatchObject({ ventana_bloqueo: 'ENTERO', precio_entrada: 'DINERO', modo_cobro_juegos: 'OPCION' });
});

test('después de up → down → up la API funciona y vuelve a anotar el historial', async () => {
    await avisoDeComida.up(qi);
    await valorDeDragomoneda.up(qi);
    const admin = await comoRol('ADMIN');
    const res = await admin.put('/configuracion/cobro').send({ modo_cobro_juegos: 'ENTRADA' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ modo_cobro_juegos: 'ENTRADA', precio_entrada: '10.00' });
    expect((await admin.get('/configuracion/cambios')).body).toHaveLength(1);
});
