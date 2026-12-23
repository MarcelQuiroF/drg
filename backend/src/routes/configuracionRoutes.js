const express = require('express');
const router = express.Router();
const configController = require('../controllers/configuracionController');
const { authenticate } = require('../middlewares/authMiddleware');
const { requierePermiso } = require('../middlewares/permisoMiddleware');

router.use(authenticate);

router.get('/', configController.listar);
router.put('/', requierePermiso('configuracion.editar'), configController.actualizarMasivo);

// Cobro de los juegos e historial (#230, ADR-014): solo el ADMIN, porque el precio es dinero
router.put('/cobro', requierePermiso('configuracion.cobro'), configController.actualizarCobro);
router.get('/cambios', requierePermiso('configuracion.cobro'), configController.listarCambios);

// Descuentos por atraso, falta y permiso (#335, RN-01, RF-44): solo el ADMIN
router.get('/asistencias', requierePermiso('configuracion.asistencias'), configController.obtenerDescuentos);
router.put('/asistencias', requierePermiso('configuracion.asistencias'), configController.actualizarDescuentos);

module.exports = router;
