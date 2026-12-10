'use strict';

// Consulta pública del saldo (#170). La validación y los límites ya pasaron en los middlewares de
// consultaPublica.js; aquí solo se responde el saldo.
const puntosPublicoService = require('../services/puntosPublicoService');
const httpCodes = require('../utils/httpCodes');

async function consultarSaldo(req, res, next) {
    try {
        res.status(httpCodes.OK.code).json(await puntosPublicoService.consultarSaldo(req.telefono));
    } catch (error) {
        next(error);
    }
}

module.exports = { consultarSaldo };
