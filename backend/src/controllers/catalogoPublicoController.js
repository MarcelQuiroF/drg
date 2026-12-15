'use strict';

// Catálogo público (#218). Los límites y las cabeceras ya pasaron en los middlewares de catalogoPublico.js.
const catalogoPublicoService = require('../services/catalogoPublicoService');
const httpCodes = require('../utils/httpCodes');

async function obtenerCatalogo(req, res, next) {
    try {
        res.status(httpCodes.OK.code).json(await catalogoPublicoService.obtenerCatalogoPublico());
    } catch (error) {
        next(error);
    }
}

module.exports = { obtenerCatalogo };
