'use strict';

// Migración del aviso de comida sin entregar (#346) con datos: up → down → up sin tocar las demás claves ni su
// historial. Jest corre los archivos de a uno, así que este puede bajarla y volver a subirla; la deja migrada.
const { comoRol } = require('../soporte/api');
const { sequelize } = require('../../src/models');
const migracion = require('../../src/migrations/20261224100000-agregar-aviso-de-comida-sin-entregar');

const CLAVE = 'avisar_comida_sin_entregar';
const qi = sequelize.getQueryInterface();
const filas = async (sql) => (await sequelize.query(sql, { replacements: { clave: CLAVE } }))[0];
const lasDemas = async () => ({
    claves: await filas('SELECT * FROM configuracion WHERE clave <> :clave ORDER BY clave'),
    cambios: await filas('SELECT * FROM configuracion_cambio WHERE clave <> :clave ORDER BY id')
});
const aviso = () => filas('SELECT tipo, valor FROM configuracion WHERE clave = :clave');
const cambiosDelAviso = () => filas('SELECT valor_nuevo FROM configuracion_cambio WHERE clave = :clave');

test('down quita solo la clave y su historial; up la vuelve a poner encendida, sin pisar la que ya existe', async () => {
    const admin = await comoRol('ADMIN');
    await admin.put('/configuracion/cobro').send({ precio_entrada: 12 }).expect(200);
    await admin
        .put('/configuracion/cierre')
        .send({ [CLAVE]: 'NO' })
        .expect(200);
    const antes = await lasDemas();
    expect(antes.cambios).toHaveLength(1);
    expect(await cambiosDelAviso()).toEqual([{ valor_nuevo: 'NO' }]);

    // Subirla otra vez no cambia lo que eligió el local
    await migracion.up(qi);
    expect(await aviso()).toEqual([{ tipo: 'OPCION', valor: 'NO' }]);

    await migracion.down(qi);
    expect(await aviso()).toEqual([]);
    expect(await cambiosDelAviso()).toEqual([]);
    expect(await lasDemas()).toEqual(antes);

    await migracion.up(qi);
    expect(await aviso()).toEqual([{ tipo: 'OPCION', valor: 'SI' }]);
    expect(await lasDemas()).toEqual(antes);
});
