'use strict';

// Primero el entorno: el resto de los módulos lee process.env al cargarse.
const { validarEntorno } = require('./config/env');

const logger = require('./config/logger');
const { detalleError } = require('./utils/detalleError');

try {
    validarEntorno();
} catch (error) {
    console.error(error.message);
    process.exit(1);
}

const app = require('./app');
const { sequelize } = require('./models');
const { escuchar } = require('./utils/escuchar');
const { programarLimpieza } = require('./utils/registroDeAccesos');
const { programarVencimiento } = require('./services/vencimientoReservasService');

const PORT = process.env.PORT || 3000;

async function startServer() {
    try {
        await sequelize.authenticate();
        logger.info('Conexión a la base de datos exitosa.');

        // Si el puerto está ocupado, escuchar() rechaza con un mensaje claro (#110)
        await escuchar(app, PORT);
        logger.info({ puerto: Number(PORT) }, 'Servidor Express escuchando.');
        programarLimpieza(); // el registro de accesos se guarda una semana (RNF-12)
        programarVencimiento(); // vence las reservas atrasadas y aparta las mesas (RN-02, RN-12, #51)
    } catch (error) {
        logger.fatal({ error: detalleError(error) }, `Error al iniciar el servidor: ${error.message}`);
        // Se cierra la conexión con la base para que el proceso termine ya, con código distinto de 0
        await sequelize.close().catch(() => {});
        process.exit(1);
    }
}

startServer();
