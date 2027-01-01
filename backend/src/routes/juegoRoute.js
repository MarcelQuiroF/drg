const express = require('express');
const router = express.Router();
const juegoController = require('../controllers/juegoController');
const { authenticate } = require('../middlewares/authMiddleware');
const { requierePermiso } = require('../middlewares/permisoMiddleware');

router.use(authenticate);
router.get('/', requierePermiso('catalogo.ver'), juegoController.listar);
router.get('/:id', requierePermiso('catalogo.ver'), juegoController.obtenerPorId);

router.post('/', requierePermiso('catalogo.gestionar'), juegoController.crear);
router.patch('/tamano', requierePermiso('catalogo.gestionar'), juegoController.asignarTamano);
router.put('/:id', requierePermiso('catalogo.gestionar'), juegoController.actualizar);
router.delete('/:id', requierePermiso('catalogo.gestionar'), juegoController.eliminar);

module.exports = router;
