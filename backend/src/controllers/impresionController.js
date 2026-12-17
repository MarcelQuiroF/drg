const impresionService = require('../services/impresionService');
const httpCodes = require('../utils/httpCodes');

// #293 (RF-15): historial de impresiones de la comanda. Quién imprime sale de la sesión.

async function listar(req, res, next) {
    try {
        res.status(httpCodes.OK.code).json(await impresionService.listar(req.params.id));
    } catch (error) {
        next(error);
    }
}

// 201 la primera vez; 200 con `repetido: true` si es un reintento con la misma clave y lo mismo
function responder(res, resultado, mensajes) {
    res.status(resultado.repetido ? httpCodes.OK.code : httpCodes.CREATED.code).json({
        message: resultado.repetido ? mensajes.repetido : mensajes.nuevo,
        ...resultado
    });
}

async function imprimir(req, res, next) {
    try {
        const resultado = await impresionService.imprimir(req.params.id, req.body, req.empleado.id);
        responder(res, resultado, { nuevo: 'Impresión registrada.', repetido: 'La impresión ya estaba registrada.' });
    } catch (error) {
        next(error);
    }
}

async function desmarcar(req, res, next) {
    try {
        const resultado = await impresionService.desmarcar(req.params.id, req.body, req.empleado.id);
        responder(res, resultado, {
            nuevo: 'Se desmarcó lo impreso: vuelve a quedar pendiente.',
            repetido: 'Ya estaba desmarcado.'
        });
    } catch (error) {
        next(error);
    }
}

module.exports = { listar, imprimir, desmarcar };
