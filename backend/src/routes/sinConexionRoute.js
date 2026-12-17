const router = require('express').Router();
const sinConexionController = require('../controllers/sinConexionController');
const { authenticate } = require('../middlewares/authMiddleware');
const { requierePermiso } = require('../middlewares/permisoMiddleware');

router.get('/foto', authenticate, requierePermiso('sin_conexion.usar'), sinConexionController.foto);
// #288: subir la cola de lo hecho sin internet (ADR-016, decisión 7)
router.post('/lotes', authenticate, requierePermiso('sin_conexion.usar'), sinConexionController.subirLote);

module.exports = router;
