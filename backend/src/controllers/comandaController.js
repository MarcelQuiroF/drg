const comandaService = require('../services/comandaService');
const httpCodes = require('../utils/httpCodes');

async function listar(req, res, next) {
    try {
        const resultado = await comandaService.listar({ rol: req.empleado.rol, zona: req.query.zona });
        // La PWA consulta cada pocos segundos: que ningún intermediario guarde datos de la sesión (#204)
        res.set('Cache-Control', 'no-cache, private');
        res.status(httpCodes.OK.code).json(resultado);
    } catch (error) {
        next(error);
    }
}

async function preparar(req, res, next) {
    try {
        const comanda = await comandaService.preparar(req.params.id, req.body, req.empleado.rol);
        res.status(httpCodes.OK.code).json({ comanda });
    } catch (error) {
        next(error);
    }
}

async function entregar(req, res, next) {
    try {
        const comanda = await comandaService.entregar(req.params.id, req.body, req.empleado.rol);
        res.status(httpCodes.OK.code).json({ comanda });
    } catch (error) {
        next(error);
    }
}

module.exports = { listar, preparar, entregar };
