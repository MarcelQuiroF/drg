const { DescuentoAtraso } = require('../models');
const httpCodes = require('../utils/httpCodes');
const configuracionService = require('../services/configuracionService');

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

async function listarCambios(req, res, next) {
    try {
        res.status(httpCodes.OK.code).json(await configuracionService.listarCambios(req.query));
    } catch (error) {
        next(error);
    }
}

async function listarDescuentosAtraso(req, res, next) {
    try {
        const descuentos = await DescuentoAtraso.findAll({
            order: [['cantidad_tiempo', 'ASC']]
        });
        res.status(httpCodes.OK.code).json(descuentos);
    } catch (error) {
        next(error);
    }
}

module.exports = {
    listar,
    actualizarMasivo,
    actualizarCobro,
    listarCambios,
    listarDescuentosAtraso
};
