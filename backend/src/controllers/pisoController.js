const AppError = require('../utils/AppError');
const pisoService = require('../services/pisoService');
const httpCodes = require('../utils/httpCodes');

async function crear(req, res, next) {
    try {
        const { nombre, numero } = req.body;
        if (!nombre || numero === undefined || numero === null || isNaN(numero)) {
            return next(new AppError(httpCodes.BAD_REQUEST.code, 'Nombre y número válido son obligatorios.'));
        }
        const nuevo = await pisoService.crearPiso(req.body);
        res.status(httpCodes.CREATED.code).json(nuevo);
    } catch (error) {
        next(error);
    }
}

async function listar(req, res, next) {
    try {
        const soloActivos = req.query.activo === 'true';
        const pisos = await pisoService.listarPisos(soloActivos);
        res.status(httpCodes.OK.code).json(pisos);
    } catch (error) {
        next(error);
    }
}

async function actualizar(req, res, next) {
    try {
        const actualizado = await pisoService.actualizarPiso(req.params.id, req.body);
        if (!actualizado) {
            return next(new AppError(httpCodes.NOT_FOUND.code, 'Piso no encontrado.'));
        }
        res.status(httpCodes.OK.code).json(actualizado);
    } catch (error) {
        next(error);
    }
}

module.exports = { crear, listar, actualizar };
