'use strict';

// La vigilancia de tests/soporte/consultasEnParalelo.js (#498) corre después de cada prueba. Aquí se
// comprueba que de verdad detecta: si pg cambiara por dentro, dejaría de avisar sin que nadie lo note.
const { sequelize } = require('../../src/models');
const { comprobarConsultas, tomarEncontradas } = require('../soporte/consultasEnParalelo');

const consulta = (n, transaction) => sequelize.query(`SELECT ${n}`, { transaction });

test('marca dos consultas a la vez dentro de una transacción', async () => {
    await sequelize.transaction((t) => Promise.all([consulta(1, t), consulta(2, t)]));
    const encontradas = tomarEncontradas();
    expect(encontradas).toHaveLength(1);
    expect(encontradas[0]).toMatch(/SELECT 2/);
    expect(encontradas[0]).toMatch(/consultasEnParalelo\.test\.js/);
});

test('hace fallar la prueba y dice qué consulta fue', async () => {
    await sequelize.transaction((t) => Promise.all([consulta(1, t), consulta(2, t)]));
    expect(comprobarConsultas).toThrow(/1 consulta\(s\) en paralelo[\s\S]*SELECT 2/);
    expect(comprobarConsultas).not.toThrow(); // la lista quedó vacía
});

test('no marca las que van una detrás de otra, ni las que usan conexiones distintas', async () => {
    await sequelize.transaction(async (t) => {
        await consulta(1, t);
        await consulta(2, t);
    });
    await Promise.all([consulta(3), consulta(4), consulta(5)]);
    expect(tomarEncontradas()).toEqual([]);
});
