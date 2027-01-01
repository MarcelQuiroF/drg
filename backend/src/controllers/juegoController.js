const AppError = require('../utils/AppError');
const juegoService = require('../services/juegoService');
const httpCodes = require('../utils/httpCodes');

// Desde #37 el precio de un juego sale de su tamaño. Si llega `precio`, se rechaza en lugar de
// ignorarlo, para que nadie crea que lo guardó.
const PRECIO_DEL_TAMANO = 'El precio de un juego sale de su tamaño: envíe tamano_id, no precio.';

async function crear(req, res, next) {
    try {
        const { categorias, ...datosJuego } = req.body;

        if (datosJuego.precio !== undefined) {
            return next(new AppError(httpCodes.BAD_REQUEST.code, PRECIO_DEL_TAMANO));
        }
        if (!datosJuego.nombre || !datosJuego.tamano_id || !datosJuego.jugadores_min || !datosJuego.jugadores_max) {
            return next(
                new AppError(httpCodes.BAD_REQUEST.code, 'Nombre, tamaño, jugadores mín. y máx. son obligatorios.')
            );
        }

        const nuevo = await juegoService.crearJuego(datosJuego, categorias);
        res.status(httpCodes.CREATED.code).json(nuevo);
    } catch (error) {
        next(error);
    }
}

async function obtenerPorId(req, res, next) {
    try {
        const { id } = req.params;
        const juego = await juegoService.obtenerJuegoPorId(id);

        if (!juego) {
            return next(new AppError(httpCodes.NOT_FOUND.code, 'Juego no encontrado.'));
        }

        res.status(httpCodes.OK.code).json(juego);
    } catch (error) {
        next(error);
    }
}

async function listar(req, res, next) {
    try {
        const juegos = await juegoService.listarJuegos();

        res.status(httpCodes.OK.code).json(juegos);
    } catch (error) {
        next(error);
    }
}

async function actualizar(req, res, next) {
    try {
        const { categorias, ...datos } = req.body;
        if (datos.precio !== undefined) {
            return next(new AppError(httpCodes.BAD_REQUEST.code, PRECIO_DEL_TAMANO));
        }
        const actualizado = await juegoService.actualizarJuego(req.params.id, datos, categorias);

        if (!actualizado) {
            return next(new AppError(httpCodes.NOT_FOUND.code, 'Juego no encontrado.'));
        }
        res.status(httpCodes.OK.code).json(actualizado);
    } catch (error) {
        next(error);
    }
}

async function asignarTamano(req, res, next) {
    try {
        const actualizados = await juegoService.asignarTamano(req.body?.ids, req.body?.tamano_id);
        res.status(httpCodes.OK.code).json({ actualizados });
    } catch (error) {
        next(error);
    }
}

async function eliminar(req, res, next) {
    try {
        const exito = await juegoService.eliminarJuego(req.params.id);
        if (!exito) return next(new AppError(httpCodes.NOT_FOUND.code, 'Juego no encontrado.'));

        res.status(httpCodes.OK.code).json({ message: 'Juego eliminado.' });
    } catch (error) {
        next(error);
    }
}

module.exports = {
    asignarTamano,
    crear,
    listar,
    actualizar,
    eliminar,
    obtenerPorId
};
