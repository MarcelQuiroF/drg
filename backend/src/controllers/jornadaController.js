'use strict';

const jornadaService = require('../services/jornadaService');
const httpCodes = require('../utils/httpCodes');
const { origenDe } = require('../utils/dispositivo');

async function actual(req, res, next) {
    try {
        res.status(httpCodes.OK.code).json(await jornadaService.actual());
    } catch (error) {
        next(error);
    }
}

async function cierres(req, res, next) {
    try {
        res.status(httpCodes.OK.code).json(await jornadaService.cierres(req.query));
    } catch (error) {
        next(error);
    }
}

// La PWA lo consulta seguido (cada 15 s con el día cerrado): que ningún intermediario guarde la
// respuesta de una sesión, y que el navegador la vuelva a pedir (con el ETag responde 304 si no cambió)
async function estado(req, res, next) {
    try {
        res.set('Cache-Control', 'no-cache, private');
        res.status(httpCodes.OK.code).json(await jornadaService.estado());
    } catch (error) {
        next(error);
    }
}

async function abrir(req, res, next) {
    try {
        const jornada = await jornadaService.abrir(req.body, origenDe(req));
        res.status(httpCodes.CREATED.code).json({ message: 'Día abierto.', jornada });
    } catch (error) {
        next(error);
    }
}

async function cerrar(req, res, next) {
    try {
        const { jornada, faltas } = await jornadaService.cerrar(req.body, origenDe(req));
        res.status(httpCodes.OK.code).json({ message: 'Día cerrado.', jornada, faltas });
    } catch (error) {
        next(error);
    }
}

// Reabrir un día cerrado (#35, RF-56): firma quien reabre (CI, contraseña y motivo)
async function reabrir(req, res, next) {
    try {
        const jornada = await jornadaService.reabrir(req.params.id, req.body, origenDe(req));
        res.status(httpCodes.OK.code).json({ message: 'Día reabierto.', jornada });
    } catch (error) {
        next(error);
    }
}

module.exports = { actual, cierres, estado, abrir, cerrar, reabrir };
