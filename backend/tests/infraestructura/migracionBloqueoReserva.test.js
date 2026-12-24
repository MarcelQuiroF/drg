'use strict';

// Migración de la ventana de 1 hora (#51) con datos: up → down → up. Jest corre los archivos de a uno, así que este
// puede bajarla y volver a subirla; la deja migrada.
const { comoRol } = require('../soporte/api');
const { sequelize } = require('../../src/models');
const migracion = require('../../src/migrations/20261224120000-apartar-mesa-una-hora-antes');

const qi = sequelize.getQueryInterface();
const ventana = async () =>
    (await sequelize.query("SELECT valor FROM configuracion WHERE clave = 'ventana_llegada'"))[0][0].valor;
const lasDemas = async () =>
    (await sequelize.query("SELECT * FROM configuracion WHERE clave <> 'ventana_llegada' ORDER BY clave"))[0];

test('pasa de 30 a 60 y vuelve, sin tocar las demás claves', async () => {
    const antes = await lasDemas();
    await migracion.down(qi);
    expect(await ventana()).toBe('30');
    await migracion.up(qi);
    expect(await ventana()).toBe('60');
    expect(await lasDemas()).toEqual(antes);
});

test('si el local ya eligió su valor, no lo pisa ni al subir ni al bajar', async () => {
    const mesero = await comoRol('MESERO');
    const elegir = (valor) =>
        mesero.put('/configuracion').send({ configuraciones: [{ clave: 'ventana_llegada', valor }] });
    await elegir(30).expect(200); // eligió 30 a propósito: hay un cambio anotado
    await migracion.up(qi);
    expect(await ventana()).toBe('30');
    await elegir(60).expect(200);
    await migracion.down(qi);
    expect(await ventana()).toBe('60');
});
