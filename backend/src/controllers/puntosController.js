'use strict';

// Dragomonedas (#164). Los controladores solo pasan los datos y la sesión al servicio; las reglas y
// los bloqueos están en services/puntosService.js.
const puntosService = require('../services/puntosService');
const puntosAdminService = require('../services/puntosAdminService');
const httpCodes = require('../utils/httpCodes');

// Una operación nueva responde 201; un reintento con la misma clave, 200 con `repetida: true`
const estadoDe = (resultado) => (resultado.repetida ? httpCodes.OK.code : httpCodes.CREATED.code);

async function consultarSaldos(req, res, next) {
    try {
        res.status(httpCodes.OK.code).json(await puntosService.consultarSaldos(req.body));
    } catch (error) {
        next(error);
    }
}

async function asignar(req, res, next) {
    try {
        const resultado = await puntosService.asignar(req.body, req.empleado.id);
        res.status(estadoDe(resultado)).json(resultado);
    } catch (error) {
        next(error);
    }
}

async function ajustar(req, res, next) {
    try {
        const resultado = await puntosService.ajustar(req.body, req.empleado.id);
        res.status(estadoDe(resultado)).json(resultado);
    } catch (error) {
        next(error);
    }
}

async function revertirMovimiento(req, res, next) {
    try {
        const resultado = await puntosService.revertirMovimiento(req.params.id, req.body, req.empleado.id);
        res.status(estadoDe(resultado)).json(resultado);
    } catch (error) {
        next(error);
    }
}

// --- #167 (I-4): carga masiva y configuración ---

async function estadoCargaMasiva(req, res, next) {
    try {
        res.status(httpCodes.OK.code).json(await puntosService.estadoCargaMasiva(req.empleado.rol));
    } catch (error) {
        next(error);
    }
}

async function cargaMasiva(req, res, next) {
    try {
        const resultado = await puntosService.cargaMasiva(req.body, req.empleado);
        res.status(estadoDe(resultado)).json(resultado);
    } catch (error) {
        next(error);
    }
}

async function obtenerConfiguracion(req, res, next) {
    try {
        res.status(httpCodes.OK.code).json(await puntosService.obtenerConfiguracion());
    } catch (error) {
        next(error);
    }
}

async function actualizarConfiguracion(req, res, next) {
    try {
        res.status(httpCodes.OK.code).json(await puntosService.actualizarConfiguracion(req.body, req.empleado.id));
    } catch (error) {
        next(error);
    }
}

async function listarClientes(req, res, next) {
    try {
        res.json(await puntosAdminService.listarClientes(req.query));
    } catch (error) {
        next(error);
    }
}

async function listarMovimientos(req, res, next) {
    try {
        res.json(await puntosAdminService.listarMovimientos(req.params.id, req.query));
    } catch (error) {
        next(error);
    }
}

async function listarOperaciones(req, res, next) {
    try {
        res.json(await puntosAdminService.listarOperaciones(req.query));
    } catch (error) {
        next(error);
    }
}

module.exports = {
    consultarSaldos,
    asignar,
    ajustar,
    revertirMovimiento,
    estadoCargaMasiva,
    cargaMasiva,
    obtenerConfiguracion,
    actualizarConfiguracion,
    listarClientes,
    listarMovimientos,
    listarOperaciones
};
