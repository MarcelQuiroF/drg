'use strict';
const fs = require('fs/promises');
const path = require('path');
const { randomUUID } = require('crypto');
const AppError = require('../utils/AppError');

function carpetaFotos() {
    const ruta = process.env.FOTOS_DIR?.trim();
    if (ruta && !path.isAbsolute(ruta)) throw new Error('FOTOS_DIR tiene que ser una ruta completa.');
    return ruta || path.resolve(__dirname, '../../fotos');
}

function extension(datos) {
    if (datos.subarray(0, 3).equals(Buffer.from('ffd8ff', 'hex'))) return 'jpg';
    if (datos.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'png';
    if (datos.toString('latin1', 0, 4) === 'RIFF' && datos.toString('latin1', 8, 12) === 'WEBP') return 'webp';
    throw new AppError(400, 'Solo se admiten fotos JPG, PNG o WebP.');
}

// El enlace publica el archivo completo sin reemplazar otro que haya aparecido mientras se copiaba.
async function publicar(carpeta, nombre, datos) {
    const creada = await fs.mkdir(carpeta, { recursive: true, mode: 0o755 });
    if (creada) await fs.chmod(carpeta, 0o755);
    const temporal = path.join(carpeta, '.' + randomUUID() + '.parcial');
    try {
        await fs.writeFile(temporal, datos, { flag: 'wx', mode: 0o644 });
        await fs.chmod(temporal, 0o644);
        await fs.link(temporal, path.join(carpeta, nombre));
    } finally {
        await fs.rm(temporal, { force: true });
    }
}

async function guardar(datos) {
    const nombre = randomUUID() + '.' + extension(datos);
    try {
        await publicar(carpetaFotos(), nombre, datos);
    } catch (error) {
        throw Object.assign(new AppError(500, 'No se pudo guardar la foto. Vuelve a intentarlo.'), { cause: error });
    }
    return '/fotos/' + nombre;
}

const patron = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}\.(?:jpg|png|webp)$/i;

async function listar(carpeta) {
    try {
        return (await fs.readdir(carpeta, { withFileTypes: true })).filter((e) => e.isFile()).map((e) => e.name);
    } catch (error) {
        if (error.code === 'ENOENT') return [];
        throw error;
    }
}

async function copiar(origen, destino, restaurando) {
    const existentes = new Set(await listar(destino));
    let cantidad = 0;
    for (const archivo of await listar(origen)) {
        const nombre = restaurando ? archivo.replace(/^foto-/, '') : archivo;
        if (!patron.test(nombre) || existentes.has(nombre)) continue;
        try {
            await publicar(destino, nombre, await fs.readFile(path.join(origen, archivo)));
            existentes.add(nombre);
            cantidad++;
        } catch (error) {
            if (error.code !== 'EEXIST') throw error;
        }
    }
    return cantidad;
}

async function respaldar(carpeta) {
    const destino = path.join(carpeta, 'fotos');
    await copiar(carpetaFotos(), destino, false);
    return (await listar(destino)).filter((n) => patron.test(n)).map((n) => path.join(destino, n));
}

function restaurar(archivo) {
    return copiar(path.join(path.dirname(archivo), 'fotos'), carpetaFotos(), true);
}

module.exports = { carpetaFotos, guardar, respaldar, restaurar };
