const sinConexionService = require('../services/sinConexionService');
const loteSinConexionService = require('../services/loteSinConexionService');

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

// POST /sin-conexion/lotes (#288): 200 aunque haya conflictos; cada operación dice su estado
async function subirLote(req, res, next) {
    res.set('Cache-Control', 'no-store');
    try {
        res.json(await loteSinConexionService.subirLote(req.body, req.empleado));
    } catch (error) {
        next(error);
    }
}

module.exports = { salud, foto, subirLote };
