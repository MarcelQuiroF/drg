'use strict';

const respaldoService = require('../services/respaldoService');
const httpCodes = require('../utils/httpCodes');

async function estado(req, res, next) {
    try {
        res.status(httpCodes.OK.code).json(respaldoService.estado());
    } catch (error) {
        next(error);
    }
}

async function crear(req, res, next) {
    try {
        res.status(httpCodes.CREATED.code).json(await respaldoService.crear('MANUAL'));
    } catch (error) {
        next(error);
    }
}

module.exports = { estado, crear };
