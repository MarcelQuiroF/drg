const express = require('express');
const router = express.Router();
const comandaController = require('../controllers/comandaController');
const { authenticate } = require('../middlewares/authMiddleware');
const { requierePermiso } = require('../middlewares/permisoMiddleware');

router.use(authenticate);

// Estados de las comandas (#204, plan de la PWA del personal §4). La zona de cada rol (cocina solo
// cocina, cafetería solo cafetería) la impone el servicio, no la ruta: es un dato de la comanda.
router.get('/', requierePermiso('comandas.ver'), comandaController.listar);
// Pendiente, En preparación y Listo, con su deshacer: cocina y cafetería (y el ADMIN)
router.post('/:id/preparar', requierePermiso('comandas.preparar'), comandaController.preparar);
// De Listo a Entregado, o al revés: mesero, cajero y ADMIN, de cualquier zona; cocina y cafetería, de la suya (#423)
router.post('/:id/entregar', requierePermiso('comandas.entregar'), comandaController.entregar);

module.exports = router;
