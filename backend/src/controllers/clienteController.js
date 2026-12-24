const AppError = require('../utils/AppError');
const clienteService = require('../services/clienteService');
const httpCodes = require('../utils/httpCodes');

async function crear(req, res, next) {
    try {
        const { nombre } = req.body;
        if (!nombre) return next(new AppError(httpCodes.BAD_REQUEST.code, 'Nombre es obligatorio.'));

        const nuevo = await clienteService.crearCliente(req.body);
        res.status(httpCodes.CREATED.code).json(nuevo);
    } catch (error) {
        next(error);
    }
}

async function listar(req, res, next) {
    try {
        const { busqueda } = req.query;
        const clientes = await clienteService.listarClientes(busqueda);
        res.status(httpCodes.OK.code).json(clientes);
    } catch (error) {
        next(error);
    }
}

async function actualizar(req, res, next) {
    try {
        // El nombre es opcional desde #164 (la caja crea clientes solo con su número), pero el que
        // ya tiene uno no se puede vaciar desde la pantalla de clientes.
        if (req.body && 'nombre' in req.body && !req.body.nombre) {
            return next(new AppError(httpCodes.BAD_REQUEST.code, 'El nombre no puede quedar vacío.'));
        }
        const actualizado = await clienteService.actualizarCliente(req.params.id, req.body);
        if (!actualizado) return next(new AppError(httpCodes.NOT_FOUND.code, 'Cliente no encontrado.'));
        res.status(httpCodes.OK.code).json(actualizado);
    } catch (error) {
        next(error);
    }
}

async function eliminar(req, res, next) {
    try {
        const exito = await clienteService.eliminarCliente(req.params.id);
        if (!exito) return next(new AppError(httpCodes.NOT_FOUND.code, 'Cliente no encontrado.'));
        res.status(httpCodes.OK.code).json({ message: 'Cliente eliminado.' });
    } catch (error) {
        next(error);
    }
}

module.exports = { crear, listar, actualizar, eliminar };
