const httpCodes = require('../utils/httpCodes');
const configuracionService = require('../services/configuracionService');
const descuentosAsistenciaService = require('../services/descuentosAsistenciaService');

async function listar(req, res, next) {
    try {
        res.status(httpCodes.OK.code).json(await configuracionService.listar());
    } catch (error) {
        next(error);
    }
}

async function actualizarMasivo(req, res, next) {
    try {
        await configuracionService.actualizarReservas(req.body?.configuraciones, req.empleado.id);
        res.status(httpCodes.OK.code).json({ message: 'Configuración actualizada con éxito.' });
    } catch (error) {
        next(error);
    }
}

async function actualizarCobro(req, res, next) {
    try {
        res.status(httpCodes.OK.code).json(await configuracionService.actualizarCobro(req.body, req.empleado.id));
    } catch (error) {
        next(error);
    }
}

async function actualizarCierre(req, res, next) {
    try {
        res.status(httpCodes.OK.code).json(await configuracionService.actualizarCierre(req.body, req.empleado.id));
    } catch (error) {
        next(error);
    }
}

async function listarCambios(req, res, next) {
    try {
        res.status(httpCodes.OK.code).json(await configuracionService.listarCambios(req.query));
    } catch (error) {
        next(error);
    }
}

async function obtenerDescuentos(req, res, next) {
    try {
        res.status(httpCodes.OK.code).json(await descuentosAsistenciaService.obtener());
    } catch (error) {
        next(error);
    }
}

async function actualizarDescuentos(req, res, next) {
    try {
        res.status(httpCodes.OK.code).json(await descuentosAsistenciaService.actualizar(req.body, req.empleado.id));
    } catch (error) {
        next(error);
    }
}

module.exports = {
    listar,
    actualizarMasivo,
    actualizarCobro,
    actualizarCierre,
    listarCambios,
    obtenerDescuentos,
    actualizarDescuentos
};
