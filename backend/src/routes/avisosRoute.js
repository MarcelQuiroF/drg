const express = require('express');
const router = express.Router();
const avisosController = require('../controllers/avisosController');
const { authenticate } = require('../middlewares/authMiddleware');
const { requierePermiso } = require('../middlewares/permisoMiddleware');

router.use(authenticate);

// Avisos de "Listo" con la app minimizada (#386). Mismo permiso que entregar: el aviso es para quien lleva el plato.
router.get('/clave', requierePermiso('comandas.entregar'), avisosController.clave);
router.post('/suscripciones', requierePermiso('comandas.entregar'), avisosController.suscribir);

module.exports = router;
