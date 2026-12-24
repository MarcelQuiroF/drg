const AppError = require('../utils/AppError');
const mesaService = require('../services/mesaService');
const httpCodes = require('../utils/httpCodes');

async function crear(req, res, next) {
    try {
        const { numero, piso_id } = req.body;
        if (!numero || !piso_id) {
            return next(new AppError(httpCodes.BAD_REQUEST.code, 'Número y Piso ID son obligatorios.'));
        }
        const nueva = await mesaService.crearMesa(req.body);
        res.status(httpCodes.CREATED.code).json(nueva);
    } catch (error) {
        next(error);
    }
}

async function listar(req, res, next) {
    try {
        const { piso_id, activo } = req.query;
        const soloActivos = activo === 'true';

        const mesas = await mesaService.listarMesas(piso_id, soloActivos);
        res.status(httpCodes.OK.code).json(mesas);
    } catch (error) {
        next(error);
    }
}

async function actualizar(req, res, next) {
    try {
        const actualizado = await mesaService.actualizarMesa(req.params.id, req.body);
        if (!actualizado) return next(new AppError(httpCodes.NOT_FOUND.code, 'Mesa no encontrada.'));
        res.status(httpCodes.OK.code).json(actualizado);
    } catch (error) {
        next(error);
    }
}

module.exports = { crear, listar, actualizar };
