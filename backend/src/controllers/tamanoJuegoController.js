const AppError = require('../utils/AppError');
const tamanoJuegoService = require('../services/tamanoJuegoService');
const httpCodes = require('../utils/httpCodes');

// GET /tamanos-juego: todos; con ?activos=true, solo los activos (el selector del formulario de juego)
async function listar(req, res, next) {
    try {
        const tamanos = await tamanoJuegoService.listarTamanos({ soloActivos: req.query.activos === 'true' });
        res.status(httpCodes.OK.code).json(tamanos);
    } catch (error) {
        next(error);
    }
}

async function crear(req, res, next) {
    try {
        const { nombre, precio, color } = req.body;
        const nuevo = await tamanoJuegoService.crearTamano({ nombre, precio, color });
        res.status(httpCodes.CREATED.code).json(nuevo);
    } catch (error) {
        next(error);
    }
}

async function actualizar(req, res, next) {
    try {
        const id = Number(req.params.id);
        const actualizado = Number.isInteger(id) ? await tamanoJuegoService.actualizarTamano(id, req.body) : null;
        if (!actualizado) {
            return next(new AppError(httpCodes.NOT_FOUND.code, 'Tamaño no encontrado.'));
        }
        res.status(httpCodes.OK.code).json(actualizado);
    } catch (error) {
        next(error);
    }
}

module.exports = { listar, crear, actualizar };
