const express = require('express');
const router = express.Router();
const jornadaController = require('../controllers/jornadaController');
const { authenticate } = require('../middlewares/authMiddleware');
const { requierePermiso } = require('../middlewares/permisoMiddleware');

// Apertura, cierre y reapertura del día (#34, #35). Abrir, cerrar y reabrir piden además el CI y la
// contraseña de quien lo hace.
router.use(authenticate);

router.get('/actual', requierePermiso('dia.abrir_cerrar'), jornadaController.actual);
// Historial de cierres (#347): montos de días anteriores, solo para quien ve los reportes
router.get('/cierres', requierePermiso('reportes.ver'), jornadaController.cierres);
// Solo { abierto }, para la PWA del personal, la cocina y la cafetería (#200)
router.get('/estado', requierePermiso('dia.ver'), jornadaController.estado);
router.post('/', requierePermiso('dia.abrir_cerrar'), jornadaController.abrir);
router.post('/actual/cerrar', requierePermiso('dia.abrir_cerrar'), jornadaController.cerrar);
// La sesión presta la pantalla del día (dia.abrir_cerrar); quien firma necesita dia.reabrir, y eso
// lo comprueba el servicio con su CI y su contraseña (RF-56, ⚠ valor de prueba: solo ADMIN, P-09).
router.post('/:id/reabrir', requierePermiso('dia.abrir_cerrar'), jornadaController.reabrir);

module.exports = router;
