const express = require('express');
const router = express.Router();
const pisoController = require('../controllers/pisoController');
const { authenticate } = require('../middlewares/authMiddleware');
const { requierePermiso } = require('../middlewares/permisoMiddleware');

router.use(authenticate);

router.get('/', requierePermiso('espacio.ver'), pisoController.listar);

router.post('/', requierePermiso('espacio.gestionar'), pisoController.crear);
// Sin DELETE: las mesas y los pisos no se borran, se desactivan con PUT { activo: false } (RN-09, #48)
router.put('/:id', requierePermiso('espacio.gestionar'), pisoController.actualizar);

module.exports = router;
