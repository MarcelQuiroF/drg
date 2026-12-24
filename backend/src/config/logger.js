'use strict';

const pino = require('pino');

const nivel = process.env.LOG_LEVEL ?? 'info';
const valido = Object.hasOwn(pino.levels.values, nivel);
const silenciar = process.env.NODE_ENV === 'test' && !process.env.MOSTRAR_LOGS;
const logger = pino(
    { level: valido ? nivel : 'info', base: undefined },
    silenciar ? { write() {} } : pino.destination({ dest: 1, sync: true })
);

if (!valido) logger.warn('LOG_LEVEL inválido. Se usará info.');

module.exports = logger;
