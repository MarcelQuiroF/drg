const sinConexionService = require('../services/sinConexionService');

async function salud(req, res, next) {
    res.set('Cache-Control', 'no-store');
    try {
        res.json(await sinConexionService.salud());
    } catch (error) {
        next(error);
    }
}

async function foto(req, res, next) {
    res.set('Cache-Control', 'no-store');
    try {
        res.json(await sinConexionService.foto(req.empleado));
    } catch (error) {
        next(error);
    }
}

module.exports = { salud, foto };
