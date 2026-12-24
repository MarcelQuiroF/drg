const express = require('express');
const router = express.Router();
const reportesController = require('../controllers/reportesController');
const { authenticate } = require('../middlewares/authMiddleware');
const { requierePermiso } = require('../middlewares/permisoMiddleware');

router.use(authenticate);
router.get('/asistencias', requierePermiso('reportes.ver'), reportesController.obtenerAsistencias);

// Órdenes de un día, con quién abrió y quién cobró cada una (#46, RF-13)
router.get('/ordenes', requierePermiso('reportes.ver'), reportesController.obtenerOrdenes);

router.get('/operaciones/empleados', requierePermiso('reportes.ver'), reportesController.obtenerEmpleados);
router.get('/operaciones', requierePermiso('reportes.ver'), reportesController.obtenerOperaciones);

router.get('/dashboard', requierePermiso('reportes.ver'), reportesController.obtenerDatosDashboard);

module.exports = router;
