'use strict';

const net = require('node:net');
const os = require('node:os');

// Pone a escuchar la app en un puerto y avisa CLARO si no se puede (#110).
//
// Express 5 le pasa el error de listen() al callback de app.listen() (ya no lo lanza como evento
// sin manejar). server.js ignoraba ese argumento: con el puerto ocupado mostraba "escuchando…" y el
// proceso quedaba vivo sin atender nada. Aquí el error se convierte en un rechazo con un mensaje
// que dice qué pasó y qué hacer, y server.js termina con código 1.
function mensajeDeError(error, puerto) {
    if (error.code === 'EADDRINUSE') {
        return (
            `El puerto ${puerto} ya está en uso: otro programa (¿otro "npm start" abierto?) lo está ocupando. ` +
            'Cierre ese programa o cambie PORT en backend/.env.'
        );
    }
    if (error.code === 'EACCES') {
        return `No hay permiso para usar el puerto ${puerto}. Use un puerto mayor que 1024 en PORT (backend/.env).`;
    }
    return `No se pudo escuchar en el puerto ${puerto}: ${error.message}`;
}

async function comprobarIPv4(puerto) {
    // En Windows un bind comodín puede coexistir con uno en una dirección concreta (#150).
    const hosts = new Set(['0.0.0.0', '127.0.0.1']);
    for (const interfaz of Object.values(os.networkInterfaces()).flat()) {
        if (interfaz.family === 'IPv4') {
            hosts.add(interfaz.address);
        }
    }

    for (const host of hosts) {
        await new Promise((resolve, reject) => {
            const sonda = net.createServer((socket) => socket.destroy());
            // Una dirección de la lista puede dejar de estar disponible antes del bind.
            sonda.once('error', (error) => (error.code === 'EADDRNOTAVAIL' ? resolve() : reject(error)));
            sonda.listen({ host, port: puerto }, () => {
                sonda.close((error) => (error ? reject(error) : resolve()));
            });
        });
    }
}

async function escuchar(app, puerto) {
    try {
        // Con PORT=0 el sistema elige el puerto durante la escucha definitiva.
        if (process.platform === 'win32' && Number(puerto) > 0) {
            await comprobarIPv4(puerto);
        }
        return await escucharExpress(app, puerto);
    } catch (error) {
        const claro = new Error(mensajeDeError(error, puerto));
        claro.code = error.code;
        throw claro;
    }
}

function escucharExpress(app, puerto) {
    return new Promise((resolve, reject) => {
        const servidor = app.listen(puerto, (error) => {
            if (error) {
                return reject(error);
            }
            resolve(servidor);
        });
    });
}

module.exports = { escuchar, mensajeDeError };
