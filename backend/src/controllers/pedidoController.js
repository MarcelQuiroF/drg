const pedidoService = require('../services/pedidoService');
const httpCodes = require('../utils/httpCodes');

// POST /ordenes/:id/pedidos (#202): 201 la primera vez; 200 con `repetido: true` si es un reintento
// de un pedido ya guardado (misma clave). Quién lo envía sale de la sesión.
async function registrar(req, res, next) {
    try {
        const resultado = await pedidoService.registrarPedido(req.params.id, req.body, req.empleado.id);
        const status = resultado.repetido ? httpCodes.OK.code : httpCodes.CREATED.code;
        res.status(status).json(resultado);
    } catch (error) {
        next(error);
    }
}

module.exports = { registrar };
