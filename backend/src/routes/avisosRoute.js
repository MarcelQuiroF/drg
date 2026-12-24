const express = require('express');
const router = express.Router();
const avisosController = require('../controllers/avisosController');
const { authenticate } = require('../middlewares/authMiddleware');
const { requierePermiso } = require('../middlewares/permisoMiddleware');

router.use(authenticate);

// Avisos de "Listo" con la app minimizada (#386). Son para quien atiende las mesas, así que piden tomar pedidos.
// No comandas.entregar: desde #423 también lo tienen cocina y cafetería, que son quienes marcan "Listo".
router.get('/clave', requierePermiso('ordenes.tomar'), avisosController.clave);
router.post('/suscripciones', requierePermiso('ordenes.tomar'), avisosController.suscribir);

module.exports = router;
