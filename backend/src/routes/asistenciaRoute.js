const express = require('express');
const router = express.Router();
const asistenciaController = require('../controllers/asistenciaController');
const { authenticate } = require('../middlewares/authMiddleware');
const { requierePermiso } = require('../middlewares/permisoMiddleware');
const { identificarEmpleado } = require('../middlewares/identificarEmpleado');

router.use(authenticate);

// Obtener las asistencias registradas hoy
router.get('/hoy', requierePermiso('asistencia.registrar'), asistenciaController.listarHoy);

// Registrar una nueva asistencia: con el CI y la contraseña del propio empleado (RF-43, #30)
router.post(
    '/',
    requierePermiso('asistencia.registrar'),
    identificarEmpleado,
    asistenciaController.registrarAsistencia
);

// Confirmar todas las llegadas pendientes (RF-43, #331). La sesión solo presta la pantalla, como al abrir el
// día: el permiso asistencia.aprobar lo tiene que tener quien firma, y lo revisa el servicio
router.post('/confirmar', requierePermiso('asistencia.registrar'), asistenciaController.confirmarAsistencias);

// Quitar o restaurar el descuento de un registro (RF-44, #331)
router.put('/:id/descuento', requierePermiso('asistencia.quitar_descuento'), asistenciaController.cambiarDescuento);

// Anular una asistencia: queda marcada, no se borra (RN-09). Si estaba confirmada, pide la firma (#30)
router.delete('/:id', requierePermiso('asistencia.aprobar'), asistenciaController.eliminarAsistencia);

module.exports = router;
