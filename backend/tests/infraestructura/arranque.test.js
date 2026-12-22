'use strict';

// Arranque con el puerto ocupado (#110): el servidor tiene que decirlo y terminar con código ≠ 0.
// Antes mostraba "Servidor Express escuchando…" y quedaba vivo sin atender nada.
const net = require('net');
const os = require('node:os');
const path = require('path');
const { spawn } = require('child_process');
const express = require('express');
const { escuchar, mensajeDeError } = require('../../src/utils/escuchar');

// Un puerto libre ocupado por otro servidor (como un segundo "npm start")
function ocuparUnPuerto(host) {
    return new Promise((resolve, reject) => {
        const ocupante = net.createServer();
        ocupante.once('error', reject);
        ocupante.listen({ port: 0, host }, () => resolve(ocupante));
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

    test.each([0, '0'])('con PORT=%p resuelve con el servidor escuchando en un puerto libre', async (valor) => {
        const servidor = await escuchar(express(), valor);
        try {
            expect(servidor.listening).toBe(true);
            expect(servidor.address().port).toBeGreaterThan(0);
        } finally {
            await cerrarServidor(servidor);
        }
    });

    test.each(['127.0.0.1', '0.0.0.0'])('rechaza un puerto ocupado solo en %s (#150)', async (host) => {
        const ocupanteIPv4 = await ocuparUnPuerto(host);
        const puertoIPv4 = ocupanteIPv4.address().port;
        try {
            const arranque = escuchar(express(), String(puertoIPv4)).then(cerrarServidor);
            await expect(arranque).rejects.toMatchObject({
                code: 'EADDRINUSE',
                message: expect.stringContaining(`El puerto ${puertoIPv4} ya está en uso`)
            });
        } finally {
            await cerrarServidor(ocupanteIPv4);
        }
    });

    test('arranca si una dirección IPv4 de una interfaz ya no está disponible (#150)', async () => {
        const reserva = await ocuparUnPuerto();
        const puertoLibre = reserva.address().port;
        await cerrarServidor(reserva);

        const interfaces = os.networkInterfaces();
        const espia = jest.spyOn(os, 'networkInterfaces').mockReturnValue({
            ...interfaces,
            interfazNoDisponible: [{ family: 'IPv4', address: '192.0.2.1' }]
        });
        let servidor;
        try {
            servidor = await escuchar(express(), String(puertoLibre));
            expect(servidor.listening).toBe(true);
        } finally {
            espia.mockRestore();
            if (servidor) await cerrarServidor(servidor);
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
                JWT_SECRET: 'arranque-110-con-32-caracteres-o-mas',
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
