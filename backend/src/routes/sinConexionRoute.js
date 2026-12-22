const router = require('express').Router();
const sinConexionController = require('../controllers/sinConexionController');
const { authenticate } = require('../middlewares/authMiddleware');
const { requierePermiso } = require('../middlewares/permisoMiddleware');

router.get('/foto', authenticate, requierePermiso('sin_conexion.usar'), sinConexionController.foto);
// #288: subir la cola de lo hecho sin internet (ADR-016, decisión 7)
router.post('/lotes', authenticate, requierePermiso('sin_conexion.usar'), sinConexionController.subirLote);
// #298: la revisión de conflictos y avisos de lo subido (ADR-016, decisión 16). Solo el ADMIN (RN-17).
router.get('/revision', authenticate, requierePermiso('sin_conexion.resolver'), sinConexionController.revision);
router.post(
    '/revision/resolver',
    authenticate,
    requierePermiso('sin_conexion.resolver'),
    sinConexionController.resolver
);

module.exports = router;
