'use strict';

// npm run respaldo:restaurar -- <archivo.dump> <base> (#75, RNF-07): restaura un respaldo en una base VACÍA del
// mismo servidor de DATABASE_URL y comprueba que cada tabla quedó con las filas que tenía al respaldar.
//
// Nunca escribe sobre una base con tablas, así que no puede pisar la que está en uso. Sirve igual para probar un
// respaldo y para recuperarse de verdad: los pasos de cada caso están en despliegue-nube.md §10.

const fs = require('fs');
const almacenFotos = require('../src/services/almacenFotos');
const path = require('path');
const { Client } = require('pg');

require('../src/config/env');

const { contarFilas, versionMayor } = require('../src/services/respaldoService');
const { correr, entornoDePostgres, programaDePostgres } = require('../src/utils/programas');

async function conectar(url, base) {
    const cliente = new Client({ connectionString: url });
    try {
        await cliente.connect();
        return cliente;
    } catch (error) {
        if (error.code !== '3D000') throw error;
        // La app no puede crear bases a propósito: su usuario tiene solo los permisos que necesita
        throw new Error(
            `La base "${base}" no existe. Créala vacía primero: ` +
                `sudo -u postgres createdb -O ${decodeURIComponent(new URL(url).username)} ${base}`,
            { cause: error }
        );
    }
}

/**
 * @param {string} archivo respaldo .dump (sin cifrar)
 * @param {string} base nombre de la base vacía donde se restaura
 * @returns {{ filas: object, comparado: boolean }} `comparado`: si estaba el .json del respaldo para comparar
 */
async function restaurar(archivo, base, urlDelServidor = process.env.DATABASE_URL) {
    if (!archivo || !base) throw new Error('Uso: npm run respaldo:restaurar -- <archivo.dump> <base vacía>');
    if (archivo.endsWith('.gpg')) {
        throw new Error('El archivo está cifrado. Ábrelo en la PC que tiene la llave privada (gpg --decrypt).');
    }
    if (!fs.existsSync(archivo)) throw new Error(`No existe el archivo ${archivo}.`);
    const destino = new URL(urlDelServidor);
    destino.pathname = `/${encodeURIComponent(base)}`;
    const url = destino.toString();

    const cliente = await conectar(url, base);
    try {
        const antes = Object.keys(await contarFilas(cliente));
        if (antes.length > 0) {
            throw new Error(`La base "${base}" no está vacía (${antes.length} tablas): no se toca.`);
        }
        const programa = programaDePostgres('pg_restore', await versionMayor(cliente));
        // En una sola transacción: si algo falla, la base queda vacía y no a medias
        await correr(
            programa,
            [
                '--no-owner',
                '--no-privileges',
                '--exit-on-error',
                '--single-transaction',
                `--dbname=${base}`,
                path.resolve(archivo)
            ],
            { env: entornoDePostgres(url) }
        );

        const filas = await contarFilas(cliente);
        const datos = archivo.replace(/\.dump$/, '.json');
        if (!fs.existsSync(datos)) return { filas, comparado: false, fotos: await almacenFotos.restaurar(archivo) };
        const esperadas = JSON.parse(fs.readFileSync(datos, 'utf8')).filas;
        const distintas = [...new Set([...Object.keys(esperadas), ...Object.keys(filas)])].filter(
            (tabla) => esperadas[tabla] !== filas[tabla]
        );
        if (distintas.length > 0) {
            const detalle = distintas.map((t) => `${t}: ${esperadas[t] ?? 'no está'} → ${filas[t] ?? 'no está'}`);
            throw new Error(`La restauración no coincide con el respaldo. ${detalle.join('; ')}`);
        }
        return { filas, comparado: true, fotos: await almacenFotos.restaurar(archivo) };
    } finally {
        await cliente.end();
    }
}

async function main() {
    const [archivo, base] = process.argv.slice(2);
    const { filas, comparado, fotos } = await restaurar(archivo, base);
    console.log('Fotos restauradas:', fotos);
    for (const [tabla, cantidad] of Object.entries(filas)) if (cantidad > 0) console.log(`  ${tabla}: ${cantidad}`);
    const total = Object.values(filas).reduce((suma, cantidad) => suma + cantidad, 0);
    console.log(`Restaurado en "${base}": ${Object.keys(filas).length} tablas y ${total} filas.`);
    console.log(
        comparado
            ? 'Coincide, tabla por tabla, con lo que había al respaldar.'
            : 'Aviso: no está el .json del respaldo, así que no se pudo comparar. Revisa las cantidades de arriba.'
    );
}

if (require.main === module) {
    main().catch((error) => {
        console.error(`No se pudo restaurar: ${error.message}`);
        process.exitCode = 1;
    });
}

module.exports = { restaurar };
