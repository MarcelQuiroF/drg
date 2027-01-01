'use strict';

// Respaldos de la base (#75, RF-54, ADR-004): crear uno, saber cómo está el último y borrar los viejos.
//
// Lo que se sabe de cada respaldo va en un .json al lado del archivo y no en una tabla: si se pierde la base,
// esa información tiene que seguir ahí, y una tabla volvería al pasado al restaurar.
const logger = require('../config/logger');
const { detalleError, errorDeRespaldo } = require('../utils/detalleError');
const fs = require('fs');
const almacenFotos = require('./almacenFotos');
const path = require('path');
const { Client } = require('pg');
const config = require('../config/config');
const { leerConfiguracion, DIAS_QUE_SE_GUARDAN, MESES_QUE_SE_GUARDAN } = require('../config/respaldos');
const programas = require('../utils/programas');
const { errorConEstado } = require('../utils/orderUtils');
const { fechaLocal, horaLocalDe } = require('../utils/fechas');
const reloj = require('../utils/reloj');

const NOMBRE = /^drg-(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})\.dump$/;
const ARCHIVO_DE_ERROR = 'ultimo-error.json';
// Un número cualquiera, solo de los respaldos (pg_advisory_lock)
const CANDADO = 75054;
const UN_MINUTO_MS = 60 * 1000;
// Un día, más un margen: el de cada madrugada tarda y no empieza siempre en el mismo segundo
const ATRASADO_MS = 26 * 60 * UN_MINUTO_MS;

const urlDeLaBase = () => config[process.env.NODE_ENV || 'development'].url;

function escribirJson(archivo, datos) {
    // Se escribe aparte y se renombra: quien lee nunca encuentra el archivo a medias
    fs.writeFileSync(`${archivo}.parcial`, JSON.stringify(datos, null, 2), { mode: 0o600 });
    fs.renameSync(`${archivo}.parcial`, archivo);
}

function leerJson(archivo) {
    try {
        return JSON.parse(fs.readFileSync(archivo, 'utf8'));
    } catch {
        return null;
    }
}

const datosDe = (carpeta, nombre) => path.join(carpeta, nombre.replace(/\.dump$/, '.json'));

// Los respaldos de la carpeta, del más nuevo al más viejo. Solo mira los que tienen el nombre de un respaldo.
function listarRespaldos(carpeta) {
    let archivos;
    try {
        archivos = fs.readdirSync(carpeta);
    } catch (error) {
        if (error.code === 'ENOENT') return []; // todavía no se hizo ninguno
        throw error;
    }
    return archivos
        .filter((nombre) => NOMBRE.test(nombre))
        .sort()
        .reverse();
}

/**
 * Cuáles se borran: quedan todos los de los últimos 14 días y el primero de cada uno de los últimos 12 meses.
 * Se cuentan días y meses QUE TIENEN RESPALDO, no los del calendario: si el servidor estuvo un mes apagado,
 * el primer respaldo nuevo no borra los anteriores.
 */
function elegirParaBorrar(nombres) {
    const ordenados = nombres.filter((nombre) => NOMBRE.test(nombre)).sort();
    const dia = (nombre) => nombre.slice(4, 12);
    const mes = (nombre) => nombre.slice(4, 10);
    const dias = new Set([...new Set(ordenados.map(dia))].slice(-DIAS_QUE_SE_GUARDAN));
    const meses = new Set([...new Set(ordenados.map(mes))].slice(-MESES_QUE_SE_GUARDAN));
    return ordenados.filter((nombre, i) => {
        const primeroDelMes = i === 0 || mes(ordenados[i - 1]) !== mes(nombre);
        return !dias.has(dia(nombre)) && !(primeroDelMes && meses.has(mes(nombre)));
    });
}

function borrarViejos(carpeta) {
    for (const nombre of elegirParaBorrar(listarRespaldos(carpeta))) {
        fs.rmSync(path.join(carpeta, nombre), { force: true });
        fs.rmSync(datosDe(carpeta, nombre), { force: true });
    }
}

// Lo que dejó a medias un respaldo que se cortó (por ejemplo, porque se reinició el servidor)
function borrarParciales(carpeta) {
    for (const archivo of fs.readdirSync(carpeta)) {
        if (/^drg-.*\.(parcial|gpg)$/.test(archivo)) fs.rmSync(path.join(carpeta, archivo), { force: true });
    }
}

function nombreNuevo(carpeta, fecha) {
    for (let instante = fecha.getTime(); ; instante += 1000) {
        const sello = `${fechaLocal(instante)}-${horaLocalDe(instante)}`.replace(/[-:]/g, '');
        const nombre = `drg-${sello.slice(0, 8)}-${sello.slice(8)}.dump`;
        if (!fs.existsSync(path.join(carpeta, nombre))) return nombre;
    }
}

/** Filas de cada tabla: { cliente: 120, orden: 3400, ... } */
async function contarFilas(cliente) {
    const { rows: tablas } = await cliente.query(
        `SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename`
    );
    const filas = {};
    for (const { tablename: tabla } of tablas) {
        const { rows } = await cliente.query(`SELECT count(*)::int AS filas FROM ${cliente.escapeIdentifier(tabla)}`);
        filas[tabla] = rows[0].filas;
    }
    return filas;
}

const versionMayor = async (cliente) =>
    Math.floor(Number((await cliente.query('SHOW server_version_num')).rows[0].server_version_num) / 10000);

// La copia que sale del servidor. Que falle no invalida el respaldo local: se anota y se avisa en el panel.
async function copiarFuera(archivo, { subir, llave }, destino = archivo) {
    if (!subir) return { estado: 'SIN_CONFIGURAR' };
    const cifrado = destino + '.gpg';
    try {
        // Con una llave PÚBLICA: el servidor puede cifrar pero no abrir las copias
        await programas.correr(
            'gpg',
            // prettier-ignore
            ['--batch', '--yes', '--trust-model', 'always', '--encrypt', '--recipient', llave, '--output', cifrado, archivo],
            { limiteMs: 2 * UN_MINUTO_MS }
        );
        await programas.correr(subir, [cifrado], { limiteMs: 5 * UN_MINUTO_MS });
        return { estado: 'SUBIDA' };
    } catch (error) {
        logger.error({ error: detalleError(error) }, 'No se pudo guardar la copia fuera del servidor');
        return { estado: 'FALLO', error: error.message };
    } finally {
        fs.rmSync(cifrado, { force: true });
    }
}

async function copiarFotosFuera(fotos, configuracion, copia) {
    const { carpeta, subir } = configuracion;
    if (!subir) return copia;
    const registro = path.join(carpeta, 'fotos-subidas.json');
    const subidas = new Set(leerJson(registro) || []);
    for (const archivo of fotos) {
        const nombre = path.basename(archivo);
        if (subidas.has(nombre)) continue;
        const resultado = await copiarFuera(archivo, configuracion, path.join(carpeta, 'foto-' + nombre));
        if (resultado.estado === 'SUBIDA') {
            subidas.add(nombre);
            escribirJson(registro, [...subidas]);
        } else {
            copia = resultado;
        }
    }
    return copia;
}

async function respaldar(cliente, { carpeta, subir, llave }, origen) {
    borrarParciales(carpeta);
    const fecha = reloj.ahora();
    const nombre = nombreNuevo(carpeta, fecha);
    const archivo = path.join(carpeta, nombre);
    const parcial = `${archivo}.parcial`;
    try {
        // pg_dump usa la misma "foto" de la base que esta transacción: las filas contadas son exactamente las
        // que quedan en el archivo aunque alguien esté cobrando, y al restaurar se pueden comparar.
        // lock_timeout: no esperar para siempre detrás de una migración.
        await cliente.query(`SET lock_timeout = '30s'`);
        await cliente.query('BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
        const { rows } = await cliente.query('SELECT pg_export_snapshot() AS foto');
        const filas = await contarFilas(cliente);
        const version = await versionMayor(cliente);
        const opciones = { env: programas.entornoDePostgres(urlDeLaBase()), limiteMs: 10 * UN_MINUTO_MS };

        // Se crea antes, vacío, para que nunca tenga otros permisos: lleva datos personales
        fs.writeFileSync(parcial, '', { mode: 0o600 });
        await programas.correr(
            programas.programaDePostgres('pg_dump', version),
            ['--format=custom', '--lock-wait-timeout=30s', `--snapshot=${rows[0].foto}`, `--file=${parcial}`],
            opciones
        );
        await cliente.query('COMMIT');
        // Leerlo entero (no solo su índice, como --list): un respaldo que no se puede abrir no sirve
        await programas.correr(programas.programaDePostgres('pg_restore', version), ['--file=-', parcial], opciones);
        fs.renameSync(parcial, archivo);

        const datos = { fecha: fecha.toISOString(), origen, tamano: fs.statSync(archivo).size, filas };
        escribirJson(datosDe(carpeta, nombre), { ...datos, copia_externa: { estado: 'PENDIENTE' } });
        let copia = await copiarFuera(archivo, { subir, llave });
        try {
            const fotos = await almacenFotos.respaldar(carpeta);
            copia = await copiarFotosFuera(fotos, { carpeta, subir, llave }, copia);
        } catch (error) {
            escribirJson(datosDe(carpeta, nombre), {
                ...datos,
                copia_externa: subir ? { estado: 'FALLO', error: error.message } : copia
            });
            throw error;
        }
        escribirJson(datosDe(carpeta, nombre), { ...datos, copia_externa: copia });
    } finally {
        fs.rmSync(parcial, { force: true });
    }
    // Al final y solo si salió bien: si los respaldos empiezan a fallar, los viejos se quedan
    borrarViejos(carpeta);
    fs.rmSync(path.join(carpeta, ARCHIVO_DE_ERROR), { force: true });
    return nombre;
}

/**
 * Hace un respaldo ahora.
 * @param {'DIARIO'|'CIERRE'|'MANUAL'|'ACTUALIZACION'} origen
 * @returns el estado (ver `estado`)
 */
async function crear(origen) {
    const configuracion = leerConfiguracion();
    if (!configuracion.carpeta) {
        const error = errorConEstado(
            409,
            'Los respaldos no están configurados en este servidor (falta RESPALDOS_DIR).'
        );
        error.datos = { codigo: 'RESPALDOS_SIN_CONFIGURAR' };
        throw error;
    }
    // Una conexión propia, fuera del grupo de la app: el candado dura lo que ella, así que si el proceso muere
    // PostgreSQL lo suelta solo. Vale también entre procesos (el de cron y el del servidor).
    const cliente = new Client({ connectionString: urlDeLaBase() });
    // Si se cae la base a mitad, el error llega también a la consulta en curso; sin esto tumbaría el servidor
    cliente.on('error', () => {});
    let conCandado = false;
    try {
        fs.mkdirSync(configuracion.carpeta, { recursive: true, mode: 0o700 });
        await cliente.connect();
        const { rows } = await cliente.query('SELECT pg_try_advisory_lock($1) AS libre', [CANDADO]);
        if (!rows[0].libre) {
            const error = errorConEstado(409, 'Ya hay un respaldo en curso. Espera a que termine.');
            error.datos = { codigo: 'RESPALDO_EN_CURSO' };
            throw error;
        }
        conCandado = true;
        await respaldar(cliente, configuracion, origen);
    } catch (error) {
        if (error.status === 409) throw error;
        anotarError(configuracion.carpeta, origen, error);
        // El detalle del programa va en la causa, sin su salida; aquí solo el aviso
        const fallo = errorDeRespaldo(
            `No se pudo hacer el respaldo. ${error.message}`,
            'No se pudo hacer el respaldo.'
        );
        throw Object.assign(fallo, { cause: error });
    } finally {
        if (conCandado) await cliente.query('SELECT pg_advisory_unlock($1)', [CANDADO]).catch(() => {});
        await cliente.end().catch(() => {});
    }
    return estado();
}

function anotarError(carpeta, origen, error) {
    logger.error({ error: detalleError(error) }, 'No se pudo hacer el respaldo');
    try {
        escribirJson(path.join(carpeta, ARCHIVO_DE_ERROR), {
            fecha: reloj.ahora().toISOString(),
            origen,
            mensaje: error.message
        });
    } catch (otro) {
        // La carpeta no se puede escribir. El panel avisa igual cuando el último pase de un día
        logger.error({ error: detalleError(otro) }, 'Tampoco se pudo anotar el error del respaldo');
    }
}

/**
 * Al cerrar el día (ADR-004). No se espera ni lanza: el día ya quedó cerrado, y que el respaldo falle o tarde
 * no puede cambiarlo. El fallo se ve en el panel.
 */
function respaldarAlCerrar() {
    if (!process.env.RESPALDOS_DIR?.trim()) return;
    crear('CIERRE').catch((error) => {
        if (error.status === 409) logger.warn(`Sin respaldo al cerrar el día: ${error.message}`);
    });
}

function fechaDelNombre(nombre) {
    const [, anio, mes, dia, hora, minuto, segundo] = NOMBRE.exec(nombre);
    return new Date(`${anio}-${mes}-${dia}T${hora}:${minuto}:${segundo}`).toISOString();
}

function leerRespaldo(carpeta, nombre) {
    const datos = leerJson(datosDe(carpeta, nombre)) || {};
    return {
        archivo: nombre,
        fecha: datos.fecha || fechaDelNombre(nombre),
        origen: datos.origen || null,
        tamano: fs.statSync(path.join(carpeta, nombre)).size,
        copia_externa: datos.copia_externa || null
    };
}

/** Lo que muestra el panel del administrador. */
function estado() {
    const { carpeta, subir } = leerConfiguracion();
    if (!carpeta) return { configurado: false };
    const nombres = listarRespaldos(carpeta);
    const ultimo = nombres.length > 0 ? leerRespaldo(carpeta, nombres[0]) : null;
    const conCopia = nombres.find((nombre) => leerJson(datosDe(carpeta, nombre))?.copia_externa?.estado === 'SUBIDA');
    return {
        configurado: true,
        ultimo,
        atrasado: !ultimo || reloj.ahora() - new Date(ultimo.fecha) > ATRASADO_MS,
        guardados: nombres.length,
        copia_externa_configurada: Boolean(subir),
        ultima_copia_externa: conCopia ? leerRespaldo(carpeta, conCopia).fecha : null,
        // Se borra con el siguiente respaldo que sale bien
        ultimo_error: leerJson(path.join(carpeta, ARCHIVO_DE_ERROR))
    };
}

module.exports = { crear, estado, respaldarAlCerrar, elegirParaBorrar, contarFilas, versionMayor };
