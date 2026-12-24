const AppError = require('../utils/AppError');
const categoriaService = require('../services/categoriaService');
const httpCodes = require('../utils/httpCodes');

async function crear(req, res, next) {
    try {
        const { nombre, tipo } = req.body ?? {};
        const nuevaCategoria = await categoriaService.crearCategoria({ nombre, tipo });
        res.status(httpCodes.CREATED.code).json(nuevaCategoria);
    } catch (error) {
        next(error);
    }
}

async function listar(req, res, next) {
    try {
        const categorias = await categoriaService.listarCategorias(req.query.tipo);
        res.status(httpCodes.OK.code).json(categorias);
    } catch (error) {
        next(error);
    }
}

async function actualizar(req, res, next) {
    try {
        const categoria = await categoriaService.actualizarCategoria(req.params.id, { nombre: req.body?.nombre });
        if (!categoria) {
            return next(new AppError(httpCodes.NOT_FOUND.code, 'Categoría no encontrada.'));
        }
        res.status(httpCodes.OK.code).json(categoria);
    } catch (error) {
        next(error);
    }
}

async function eliminar(req, res, next) {
    try {
        const resultado = await categoriaService.eliminarCategoria(req.params.id);
        if (!resultado) {
            return next(new AppError(httpCodes.NOT_FOUND.code, 'Categoría no encontrada.'));
        }
        res.status(httpCodes.OK.code).json({ message: 'Categoría eliminada.' });
    } catch (error) {
        next(error);
    }
}

module.exports = {
    crear,
    actualizar,
    listar,
    eliminar
};
