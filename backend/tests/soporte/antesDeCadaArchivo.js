'use strict';

// Corre antes de cada archivo de pruebas (setupFilesAfterEnv): cada archivo empieza con la
// base recién sembrada y no depende de lo que hicieron los demás.
const fs = require('fs');
const { sequelize } = require('../../src/models');
const { reiniciarDatos } = require('./baseDePruebas');
const { reiniciarLimites } = require('../../src/utils/limiteDeCredenciales');
const { vigilarConsultas, comprobarConsultas } = require('./consultasEnParalelo');

// Una transacción es una sola conexión: sus consultas van de a una (#498)
vigilarConsultas();

// La app escribe mensajes con console.log (en cada login) y console.error (cada controlador
// imprime el error antes de pasarlo a errorHandler). En las pruebas solo ensucian la salida:
// se silencian, salvo con MOSTRAR_LOGS=1. Los fallos de las pruebas los informa Jest igual.
if (!process.env.MOSTRAR_LOGS) {
    jest.spyOn(console, 'log').mockImplementation(() => {});
    jest.spyOn(console, 'error').mockImplementation(() => {});
}

beforeAll(async () => {
    await reiniciarDatos(sequelize);
});

// Cada prueba empieza sin intentos fallidos previos (#174); si no, las pruebas que fallan la firma a
// propósito agotarían el límite de la IP de pruebas y se bloquearían entre sí
beforeEach(reiniciarLimites);

afterEach(comprobarConsultas);

afterAll(async () => {
    await sequelize.close();
    fs.rmSync(process.env.REGISTRO_ACCESOS_DIR, { recursive: true, force: true });
});
