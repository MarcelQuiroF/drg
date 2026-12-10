'use strict';

// Rutas SIN sesión, bajo /api/v1/publico (#170, I-8 del plan de puntos). Hoy hay una sola. Se monta en
// app.js ANTES del express.json() global: esta ruta lee su propio cuerpo, de 128 bytes como máximo.
const express = require('express');
const router = express.Router();
const puntosPublicoController = require('../controllers/puntosPublicoController');
const consultaPublica = require('../middlewares/consultaPublica');

router.use(consultaPublica.cabeceras);

router.post(
    '/puntos',
    consultaPublica.limitarPorIp,
    consultaPublica.exigirJson,
    consultaPublica.leerCuerpo,
    consultaPublica.limitarPorNumero,
    puntosPublicoController.consultarSaldo
);

module.exports = router;
