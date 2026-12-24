'use strict';

const { createHash } = require('node:crypto');
const { readdirSync, readFileSync } = require('node:fs');
const path = require('node:path');
const { dependencies } = require('../../package.json');

const excluir = new Set(['sw.js', 'archivos-caja.js', 'login.html', 'login.js']);

function recursosCaja(raiz) {
    const archivos = [];
    for (const carpeta of ['html', 'js', 'css', 'assets/iconos', 'assets/productos', 'assets/imagenes']) {
        for (const archivo of readdirSync(path.join(raiz, carpeta), { recursive: true })) {
            if (carpeta === 'assets/imagenes' && !archivo.startsWith('imagenMesa')) continue;
            if (!/\.(html|js|css|webmanifest|png|svg|webp)$/i.test(archivo) || excluir.has(path.basename(archivo)))
                continue;
            archivos.push('/' + carpeta + '/' + archivo.split(path.sep).join('/'));
        }
    }

    // La regla de los celulares (#392) se comparte con la PWA de puntos y vive en su carpeta. Es lo único de ahí
    // que usa la caja: sin este archivo no abriría sin internet.
    archivos.push('/puntos/telefono.js');

    const hash = createHash('sha256');
    for (const ruta of archivos.sort()) {
        hash.update(readFileSync(path.join(raiz, ruta)));
    }
    // Los recursos de npm se distribuyen con versiones exactas. Otras dependencias no afectan a la caja.
    for (const paquete of ['@fortawesome/fontawesome-free', '@fontsource/poppins', 'chart.js']) {
        hash.update(dependencies[paquete]);
    }
    archivos.push('/vendor/chartjs/chart.umd.min.js');
    archivos.push('/vendor/fontawesome/css/all.min.css');
    for (const fuente of ['brands-400', 'regular-400', 'solid-900', 'v4compatibility']) {
        archivos.push('/vendor/fontawesome/webfonts/fa-' + fuente + '.woff2');
    }
    for (let peso = 100; peso <= 900; peso += 100) {
        archivos.push(
            '/vendor/poppins/latin-' + peso + '.css',
            '/vendor/poppins/files/poppins-latin-' + peso + '-normal.woff2'
        );
    }
    const version = hash.update(JSON.stringify(archivos)).digest('hex').slice(0, 16);
    return { archivos, version };
}

module.exports = { recursosCaja };
