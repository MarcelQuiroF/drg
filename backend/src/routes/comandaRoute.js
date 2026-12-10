const express = require('express');
const router = express.Router();
const comandaController = require('../controllers/comandaController');
const { authenticate } = require('../middlewares/authMiddleware');
const { requierePermiso } = require('../middlewares/permisoMiddleware');

router.use(authenticate);

// #200: comandas.gestionar se dividió en ver, preparar y entregar. Hasta que la issue de comandas
// reemplace `avanzar` por `preparar` y `entregar`, avanzar pide comandas.preparar (lo hace la cocina);
// ninguna pantalla lo usa hoy.
router.get('/', requierePermiso('comandas.ver'), comandaController.listar);

router.post('/:id/avanzar', requierePermiso('comandas.preparar'), comandaController.avanzar);

module.exports = router;
