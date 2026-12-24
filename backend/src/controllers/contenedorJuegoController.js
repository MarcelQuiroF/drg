const AppError = require('../utils/AppError');
const contenedorJuegoService = require('../services/contenedorJuegoService');
const httpCodes = require('../utils/httpCodes');

async function agregar(req, res, next) {
    try {
        const { orden_id, juego_id, cantidad } = req.body;

        if (!orden_id || !juego_id || !cantidad) {
            return next(new AppError(httpCodes.BAD_REQUEST.code, 'Orden ID, Juego ID y Cantidad son obligatorios.'));
        }

        // #282: con clave, un reintento responde 200 con el mismo préstamo y repetido: true
        const { linea, repetido } = await contenedorJuegoService.agregarJuego(req.body);
        res.status(repetido ? httpCodes.OK.code : httpCodes.CREATED.code).json({ ...linea.toJSON(), repetido });
    } catch (error) {
        next(error);
    }
}

async function listar(req, res, next) {
    try {
        const { orden_id } = req.query;
        if (!orden_id) {
            return next(new AppError(httpCodes.BAD_REQUEST.code, 'Se requiere orden_id.'));
        }
        const items = await contenedorJuegoService.listarPorOrden(orden_id);
        res.status(httpCodes.OK.code).json(items);
    } catch (error) {
        next(error);
    }
}

// #42: solo cantidad (para bajar) y comentario; los demás campos se ignoran
async function actualizar(req, res, next) {
    try {
        const linea = await contenedorJuegoService.actualizarJuego(req.params.id, req.body);
        if (!linea) return next(new AppError(httpCodes.NOT_FOUND.code, 'Registro de juego no encontrado.'));

        res.status(httpCodes.OK.code).json(linea);
    } catch (error) {
        next(error);
    }
}

async function finalizarJuego(req, res, next) {
    try {
        const actualizado = await contenedorJuegoService.terminarJuego(req.params.id);
        if (!actualizado) return next(new AppError(httpCodes.NOT_FOUND.code, 'Registro de juego no encontrado.'));

        res.status(httpCodes.OK.code).json({
            message: 'Juego finalizado (Hora fin registrada).',
            data: actualizado
        });
    } catch (error) {
        next(error);
    }
}

async function eliminar(req, res, next) {
    try {
        const exito = await contenedorJuegoService.eliminarJuego(req.params.id);
        if (!exito) return next(new AppError(httpCodes.NOT_FOUND.code, 'Registro no encontrado.'));

        res.status(httpCodes.OK.code).json({ message: 'Juego eliminado de la orden.' });
    } catch (error) {
        next(error);
    }
}

module.exports = { agregar, listar, actualizar, finalizarJuego, eliminar };
