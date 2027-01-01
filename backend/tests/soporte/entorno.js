'use strict';

const os = require('os');
const path = require('path');

// Se carga antes que cualquier otro módulo, en globalSetup y en cada archivo de pruebas.
// Fija un entorno igual en todas las máquinas (también en el CI de #19).

// Las pruebas arrancan en UTC, como el CI y como un servidor sin configurar. La aplicación
// tiene que poner sola la zona del negocio (America/La_Paz) al cargar config/env.js (#27): si
// no lo hiciera, las pruebas de zona horaria fallarían. Por eso va ANTES del require.
process.env.TZ = 'UTC';

// El registro de accesos (#192) escribe en una carpeta temporal, no en backend/logs. Con el pid: dos corridas
// a la vez no se mezclan. La borra antesDeCadaArchivo.js.
process.env.REGISTRO_ACCESOS_DIR = path.join(os.tmpdir(), `drg-accesos-${process.pid}`);

process.env.FOTOS_DIR = path.join(os.tmpdir(), 'drg-fotos-' + process.pid);

// backend/.env puede traer DATABASE_URL_TEST; las variables del sistema tienen prioridad.
require('../../src/config/env');

// Jest ya pone NODE_ENV=test; se fija igual por si se ejecuta de otra forma.
process.env.NODE_ENV = 'test';

// Valores solo para pruebas: no hace falta definirlos en .env.
process.env.JWT_SECRET = process.env.JWT_SECRET_TEST || 'secreto-solo-para-pruebas';
process.env.JWT_EXPIRATION = '1h';

// El seed se niega a correr sin permiso explícito (#188); las pruebas lo cargan en cada archivo.
process.env.PERMITIR_SEED = '1';

// Origen de la landing para las pruebas del catálogo público (#218): es el único que recibe CORS en esa ruta.
process.env.LANDING_ORIGINS = 'https://landing.example';
