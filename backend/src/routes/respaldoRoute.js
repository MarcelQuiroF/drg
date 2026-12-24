const express = require('express');
const router = express.Router();
const respaldoController = require('../controllers/respaldoController');
const { authenticate } = require('../middlewares/authMiddleware');
const { requierePermiso } = require('../middlewares/permisoMiddleware');

// Respaldos de la base (#75, RF-54). El archivo no se descarga por la API: tiene los datos de clientes y
// empleados y los hash de las contraseñas.
router.use(authenticate);

router.get('/', requierePermiso('respaldos.gestionar'), respaldoController.estado);
router.post('/', requierePermiso('respaldos.gestionar'), respaldoController.crear);

module.exports = router;
