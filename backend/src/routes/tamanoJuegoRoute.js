const express = require('express');
const router = express.Router();
const tamanoJuegoController = require('../controllers/tamanoJuegoController');
const { authenticate } = require('../middlewares/authMiddleware');
const { requierePermiso } = require('../middlewares/permisoMiddleware');

// Tamaños de juego (#37, RF-57). Sin DELETE: un tamaño se desactiva (PUT con activo: false).
// Gestionarlos es lo mismo que cambiar el precio de un producto: catalogo.gestionar (solo ADMIN).
router.use(authenticate);

router.get('/', requierePermiso('catalogo.ver'), tamanoJuegoController.listar);
router.post('/', requierePermiso('catalogo.gestionar'), tamanoJuegoController.crear);
router.put('/:id', requierePermiso('catalogo.gestionar'), tamanoJuegoController.actualizar);

module.exports = router;
