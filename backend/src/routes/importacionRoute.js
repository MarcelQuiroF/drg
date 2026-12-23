const express = require('express');
const router = express.Router();
const recibirExcel = require('../middlewares/recibirExcel');
const importacionController = require('../controllers/importacionController');
const { authenticate } = require('../middlewares/authMiddleware');
const { requierePermiso } = require('../middlewares/permisoMiddleware');

router.use(authenticate);

router.post('/productos', requierePermiso('importacion.usar'), recibirExcel, importacionController.importarProductos);
router.post('/juegos', requierePermiso('importacion.usar'), recibirExcel, importacionController.importarJuegos);
router.get(
    '/plantillas/productos',
    requierePermiso('importacion.usar'),
    importacionController.descargarPlantillaProductos
);
router.get('/plantillas/juegos', requierePermiso('importacion.usar'), importacionController.descargarPlantillaJuegos);

module.exports = router;
