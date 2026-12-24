'use strict';

// Respaldos de la base (#75, RF-54, ADR-004). Se activan con RESPALDOS_DIR: en desarrollo y en las pruebas no
// está, y cerrar el día no respalda nada.
const path = require('path');
const { errorDeRespaldo } = require('../utils/detalleError');

// ⚠ Valores de prueba (ADR-004, P-14): los decide Marcelo
const DIAS_QUE_SE_GUARDAN = 14;
const MESES_QUE_SE_GUARDAN = 12;

const leer = (nombre) => process.env[nombre]?.trim() || null;

/**
 * Se lee en cada uso para que las pruebas usen su propia carpeta. Lanza si está mal escrita: el servidor no
 * arranca (config/env.js), en lugar de fallar de madrugada cuando nadie mira.
 * @returns {{ carpeta: string|null, subir: string|null, llave: string|null }}
 */
function leerConfiguracion() {
    const configuracion = {
        carpeta: leer('RESPALDOS_DIR'),
        // Programa que copia un archivo fuera del servidor. Recibe la ruta del archivo cifrado
        subir: leer('RESPALDO_SUBIR'),
        // Llave pública de gpg con la que se cifra esa copia
        llave: leer('RESPALDO_LLAVE_GPG')
    };
    for (const [nombre, ruta] of [
        ['RESPALDOS_DIR', configuracion.carpeta],
        ['RESPALDO_SUBIR', configuracion.subir]
    ]) {
        // Relativa, dependería de desde dónde se corre: cron y el servidor usarían carpetas distintas
        if (ruta && !path.isAbsolute(ruta))
            throw errorDeRespaldo(
                `${nombre} tiene que ser una ruta completa (es "${ruta}").`,
                `${nombre} tiene que ser una ruta completa.`
            );
    }
    if (configuracion.subir && !configuracion.llave) {
        throw errorDeRespaldo(
            'RESPALDO_SUBIR necesita RESPALDO_LLAVE_GPG: la copia que sale del servidor tiene datos personales y va cifrada.'
        );
    }
    return configuracion;
}

module.exports = { leerConfiguracion, DIAS_QUE_SE_GUARDAN, MESES_QUE_SE_GUARDAN };
