'use strict';

// Dragomonedas: /api/v1/puntos (plan de puntos v2, §5). Cada issue del plan agrega sus rutas en SU
// sección, separada de las demás por una línea en blanco: así los PRs en paralelo no tocan las mismas
// líneas (AGENTS.md). Los permisos ya están todos en config/permisos.js desde #164.
const express = require('express');
const router = express.Router();
const puntosController = require('../controllers/puntosController');
const { authenticate } = require('../middlewares/authMiddleware');
const { requierePermiso } = require('../middlewares/permisoMiddleware');

router.use(authenticate);

// --- #164 (I-3): saldos, asignación después del cobro, ajustes y reversiones ---
router.post('/saldos', requierePermiso('puntos.asignar'), puntosController.consultarSaldos);
router.post('/asignaciones', requierePermiso('puntos.asignar'), puntosController.asignar);
router.post('/ajustes', requierePermiso('puntos.ajustar'), puntosController.ajustar);
router.post('/movimientos/:id/reversion', requierePermiso('puntos.ajustar'), puntosController.revertirMovimiento);

// --- I-4: carga masiva y configuración de los puntos (puntos.carga_masiva, puntos.ajustar) ---

// --- I-6: clientes, historial y control de operaciones del administrador (puntos.ver) ---

module.exports = router;
