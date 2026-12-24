const avisosService = require('../services/avisosService');
const httpCodes = require('../utils/httpCodes');

function clave(req, res, next) {
    try {
        res.status(httpCodes.OK.code).json({ clave: avisosService.clavePublica() });
    } catch (error) {
        next(error);
    }
}

async function suscribir(req, res, next) {
    try {
        await avisosService.suscribir(req.empleado, req.sesion, req.body);
        res.status(httpCodes.OK.code).json({ message: 'Este celular va a recibir los avisos.' });
    } catch (error) {
        next(error);
    }
}

module.exports = { clave, suscribir };
