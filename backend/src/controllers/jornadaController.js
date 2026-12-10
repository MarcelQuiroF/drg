'use strict';

const jornadaService = require('../services/jornadaService');
const httpCodes = require('../utils/httpCodes');

async function actual(req, res, next) {
    try {
        res.status(httpCodes.OK.code).json(await jornadaService.actual());
    } catch (error) {
        next(error);
    }
}

async function abrir(req, res, next) {
    try {
        const jornada = await jornadaService.abrir(req.body, req.ip);
        res.status(httpCodes.CREATED.code).json({ message: 'Día abierto.', jornada });
    } catch (error) {
        next(error);
    }
}

async function cerrar(req, res, next) {
    try {
        const jornada = await jornadaService.cerrar(req.body, req.ip);
        res.status(httpCodes.OK.code).json({ message: 'Día cerrado.', jornada });
    } catch (error) {
        next(error);
    }
}

// Reabrir un día cerrado (#35, RF-56): firma quien reabre (CI, contraseña y motivo)
async function reabrir(req, res, next) {
    try {
        const jornada = await jornadaService.reabrir(req.params.id, req.body, req.ip);
        res.status(httpCodes.OK.code).json({ message: 'Día reabierto.', jornada });
    } catch (error) {
        next(error);
    }
}

module.exports = { actual, abrir, cerrar, reabrir };
