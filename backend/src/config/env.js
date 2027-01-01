'use strict';

const path = require('path');
const { carpetaFotos } = require('../services/almacenFotos');
const { leerOrigenesPermitidos, leerOrigenesLanding } = require('./cors');
const { leerConfiguracion: leerRespaldos } = require('./respaldos');
const { leerClaves: leerClavesDeAvisos } = require('./avisos');

// Carga backend/.env sin importar desde qué carpeta se ejecute el proceso
// (npm start, sequelize-cli o un script suelto). Las variables que ya
// existen en el entorno tienen prioridad sobre las del archivo.
require('dotenv').config({ path: path.resolve(__dirname, '..', '..', '.env'), quiet: true });
// El logger lee LOG_LEVEL después de cargar .env.
const logger = require('./logger');

// Zona horaria del negocio (#27). Se fija aquí, en el primer archivo que cargan el servidor,
// sequelize-cli y las pruebas, para que no dependa de cómo esté configurada la PC o el CI (que
// corre en UTC): new Date(), setHours y toTimeString trabajan en la hora de Bolivia. Sequelize
// usa la misma zona (config.js). Bolivia no tiene horario de verano: siempre es UTC-4.
const ZONA_HORARIA = 'America/La_Paz';
process.env.TZ = ZONA_HORARIA;

const VARIABLES_OBLIGATORIAS = {
    DATABASE_URL: 'conexión a PostgreSQL (la usan las migraciones, el seed y la aplicación)',
    JWT_SECRET: 'clave para firmar los tokens de sesión'
};

// Un secreto corto se puede adivinar sin conexión a partir de un solo token, y quien lo adivina fabrica
// sesiones de cualquiera (#191). 32 bytes es el mínimo de HS256 (RFC 7518, sección 3.2).
const LARGO_MINIMO_SECRETO = 32;

// Detiene el arranque con un mensaje claro si falta una variable obligatoria,
// en lugar de fallar más tarde (por ejemplo, recién en el primer login).
function validarEntorno() {
    const faltantes = Object.keys(VARIABLES_OBLIGATORIAS).filter(
        (nombre) => !process.env[nombre] || !process.env[nombre].trim()
    );

    if (faltantes.length > 0) {
        const detalle = faltantes.map((nombre) => `  - ${nombre}: ${VARIABLES_OBLIGATORIAS[nombre]}`).join('\n');
        throw new Error(
            `Faltan variables de entorno obligatorias:\n${detalle}\n` +
                'Copia backend/.env.example a backend/.env y completa los valores.'
        );
    }

    if (process.env.JWT_SECRET.trim().length < LARGO_MINIMO_SECRETO) {
        throw new Error(
            `JWT_SECRET es demasiado corto: tiene que tener al menos ${LARGO_MINIMO_SECRETO} caracteres al azar.\n` +
                "Genera uno con: node -e \"console.log(require('crypto').randomBytes(32).toString('hex'))\"\n" +
                'y ponlo en backend/.env. Las sesiones abiertas se cierran: todos vuelven a iniciar sesión.'
        );
    }

    // CORS_ORIGINS mal escrita detiene el arranque; si no, fallaría recién cuando otro origen llame a la API
    leerOrigenesPermitidos();
    // Lo mismo con LANDING_ORIGINS, el CORS de la ruta pública del catálogo (#218)
    leerOrigenesLanding();
    // Y con los respaldos (#75): fallarían recién de madrugada
    leerRespaldos();
    carpetaFotos();
    // Y con las claves de los avisos (#386): con una mal copiada ningún aviso llegaría, sin ningún error a la vista
    leerClavesDeAvisos();

    if (process.env.DATABASE_URL2) {
        logger.warn('Aviso: DATABASE_URL2 ya no se usa. La aplicación se conecta con DATABASE_URL.');
    }
}

module.exports = { validarEntorno, VARIABLES_OBLIGATORIAS, ZONA_HORARIA };
