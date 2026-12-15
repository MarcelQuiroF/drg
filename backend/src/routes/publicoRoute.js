'use strict';

// Rutas SIN sesión, bajo /api/v1/publico: la consulta del saldo (#170, I-8 del plan de puntos) y el catálogo
// de la landing (#218). Se monta en app.js ANTES del express.json() global: la de puntos lee su propio
// cuerpo, de 128 bytes como máximo.
const express = require('express');
const router = express.Router();
const puntosPublicoController = require('../controllers/puntosPublicoController');
const catalogoPublicoController = require('../controllers/catalogoPublicoController');
const consultaPublica = require('../middlewares/consultaPublica');
const catalogoPublico = require('../middlewares/catalogoPublico');
const { crearCorsLanding } = require('../config/cors');

// Las cabeceras de la consulta del saldo (no-store) son solo de /puntos: el catálogo se cachea
router.use('/puntos', consultaPublica.cabeceras);

router.post(
    '/puntos',
    consultaPublica.limitarPorIp,
    consultaPublica.exigirJson,
    consultaPublica.leerCuerpo,
    consultaPublica.limitarPorNumero,
    puntosPublicoController.consultarSaldo
);

// Solo lectura (GET y HEAD); cualquier otro método cae en el 404 general. El CORS de esta ruta es el
// único que acepta el origen de la landing (LANDING_ORIGINS).
router.get(
    '/catalogo',
    crearCorsLanding(),
    catalogoPublico.cabeceras,
    catalogoPublico.limitarPorIp,
    catalogoPublicoController.obtenerCatalogo
);

module.exports = router;
