const router = require('express').Router();
const sinConexionController = require('../controllers/sinConexionController');
const { authenticate } = require('../middlewares/authMiddleware');
const { requierePermiso } = require('../middlewares/permisoMiddleware');

router.get('/foto', authenticate, requierePermiso('sin_conexion.usar'), sinConexionController.foto);

module.exports = router;
