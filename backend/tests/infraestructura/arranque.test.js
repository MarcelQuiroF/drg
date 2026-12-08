'use strict';

// Arranque con el puerto ocupado (#110): el servidor tiene que decirlo y terminar con código ≠ 0.
// Antes mostraba "Servidor Express escuchando…" y quedaba vivo sin atender nada.
const net = require('net');
const path = require('path');
const { spawn } = require('child_process');
const express = require('express');
const { escuchar, mensajeDeError } = require('../../src/utils/escuchar');

// Un puerto libre ocupado por otro servidor (como un segundo "npm start")
function ocuparUnPuerto() {
    return new Promise((resolve, reject) => {
        const ocupante = net.createServer();
        ocupante.once('error', reject);
        ocupante.listen(0, () => resolve(ocupante));
    });
}

function cerrarServidor(servidor) {
    return new Promise((resolve, reject) => servidor.close((error) => (error ? reject(error) : resolve())));
}

let ocupante;
let puerto;

beforeAll(async () => {
    ocupante = await ocuparUnPuerto();
    puerto = ocupante.address().port;
});

afterAll(() => ocupante && cerrarServidor(ocupante));

describe('escuchar()', () => {
    test('con el puerto ocupado rechaza con un mensaje claro', async () => {
        const arranque = escuchar(express(), puerto).then(async (servidor) => {
            await cerrarServidor(servidor);
        });
        await expect(arranque).rejects.toMatchObject({
            code: 'EADDRINUSE',
            message: expect.stringMatching(new RegExp(`puerto ${puerto} ya está en uso.*PORT`))
        });
    });

    test('con un puerto libre resuelve con el servidor escuchando', async () => {
        const servidor = await escuchar(express(), 0);
        try {
            expect(servidor.listening).toBe(true);
        } finally {
            await cerrarServidor(servidor);
        }
    });

    test('un puerto sin permiso tiene su propio mensaje', () => {
        expect(mensajeDeError({ code: 'EACCES' }, 80)).toMatch(/permiso para usar el puerto 80/);
    });
});

describe('npm start (src/server.js) con el puerto ocupado', () => {
    test('muestra el error, no dice "escuchando" y termina con código distinto de 0', async () => {
        const hijo = spawn(process.execPath, [path.join(__dirname, '../../src/server.js')], {
            env: {
                ...process.env,
                NODE_ENV: 'development',
                // La base de pruebas: el servidor solo se conecta para comprobar que existe
                DATABASE_URL: process.env.DATABASE_URL_TEST,
                JWT_SECRET: 'arranque-110',
                PORT: String(puerto)
            }
        });
        let salida = '';
        hijo.stdout.on('data', (d) => (salida += d));
        hijo.stderr.on('data', (d) => (salida += d));

        const codigo = await new Promise((resolve, reject) => {
            const reloj = setTimeout(() => {
                hijo.kill(); // antes de #110 el proceso no terminaba nunca
            }, 15000);
            hijo.once('error', reject);
            hijo.once('close', (c) => {
                clearTimeout(reloj);
                resolve(c);
            });
        });

        expect(codigo).toBe(1);
        expect(salida).toMatch(`El puerto ${puerto} ya está en uso`);
        expect(salida).not.toMatch(/escuchando/);
    }, 20000);
});
