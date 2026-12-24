'use strict';

// Programas de PostgreSQL (pg_dump, pg_restore) y los demás que usan los respaldos (#75).
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const { errorDeRespaldo } = require('./detalleError');

const LARGO_DEL_ERROR = 500;

/**
 * Corre un programa sin pasar por una shell (los argumentos no se interpretan) y espera a que termine.
 * Si falla, lanza con lo que escribió en stderr. `limiteMs`: pasado ese tiempo se lo detiene, para que uno
 * colgado no impida los respaldos siguientes.
 */
function correr(programa, argumentos, { env = {}, limiteMs } = {}) {
    const nombre = path.basename(programa);
    return new Promise((resolve, reject) => {
        const proceso = spawn(programa, argumentos, {
            env: { ...process.env, ...env },
            stdio: ['ignore', 'ignore', 'pipe'],
            timeout: limiteMs,
            killSignal: 'SIGKILL',
            windowsHide: true
        });
        let salida = '';
        proceso.stderr.on('data', (trozo) => {
            if (salida.length < LARGO_DEL_ERROR) salida += trozo;
        });
        proceso.on('error', (error) => {
            if (error.code === 'ENOENT') return reject(errorDeRespaldo(`No se encontró el programa ${nombre}.`));
            reject(errorDeRespaldo(error.message, `No se pudo ejecutar ${nombre}: ${error.code}`));
        });
        // Al detener un script, los programas que lanzó pueden seguir con stderr abierto y 'close' no llegaría
        proceso.on('exit', (_codigo, senal) => senal && proceso.stderr.destroy());
        proceso.on('close', (codigo, senal) => {
            if (codigo === 0) return resolve();
            const motivo = senal
                ? 'se detuvo antes de terminar o tardó demasiado'
                : salida.trim().slice(0, LARGO_DEL_ERROR);
            const diagnostico = `${nombre} falló: ${senal ? motivo : `código ${codigo}`}`;
            reject(errorDeRespaldo(motivo ? `${nombre} falló: ${motivo}` : diagnostico, diagnostico));
        });
    });
}

// La conexión va en variables de entorno y no como argumento: los argumentos de un proceso los ve cualquier
// usuario del servidor con `ps`, y DATABASE_URL lleva la contraseña.
function entornoDePostgres(urlTexto) {
    const url = new URL(urlTexto);
    const entorno = {
        PGHOST: url.hostname.replace(/^\[|\]$/g, ''),
        PGPORT: url.port || '5432',
        PGUSER: decodeURIComponent(url.username),
        PGPASSWORD: decodeURIComponent(url.password),
        PGDATABASE: nombreDeLaBase(urlTexto),
        PGAPPNAME: 'drg-respaldos'
    };
    const ssl = url.searchParams.get('sslmode');
    if (ssl) entorno.PGSSLMODE = ssl;
    return entorno;
}

const nombreDeLaBase = (urlTexto) => decodeURIComponent(new URL(urlTexto).pathname.replace(/^\//, ''));

/**
 * Dónde está pg_dump o pg_restore: en PG_BIN_DIR, en la carpeta de la versión del servidor (la del instalador de
 * Windows, que no la agrega al PATH, o la de Debian y Ubuntu) o en el PATH. Se busca la misma versión porque un
 * pg_restore más nuevo que el servidor le manda opciones que no conoce y no restaura.
 * @param {number} version versión mayor del servidor de PostgreSQL
 */
function programaDePostgres(nombre, version) {
    if (process.env.PG_BIN_DIR) return path.join(process.env.PG_BIN_DIR, nombre);
    const windows = process.platform === 'win32';
    const instalado = windows
        ? path.join(process.env.ProgramFiles || 'C:\\Program Files', 'PostgreSQL', `${version}`, 'bin', `${nombre}.exe`)
        : path.join('/usr/lib/postgresql', `${version}`, 'bin', nombre);
    return fs.existsSync(instalado) ? instalado : nombre;
}

module.exports = { correr, entornoDePostgres, nombreDeLaBase, programaDePostgres };
