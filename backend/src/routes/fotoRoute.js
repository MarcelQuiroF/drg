const router = require('express').Router();
const { authenticate } = require('../middlewares/authMiddleware');
const { requierePermiso } = require('../middlewares/permisoMiddleware');
const recibirFoto = require('../middlewares/recibirFoto');
const fotoController = require('../controllers/fotoController');
router.post('/', authenticate, requierePermiso('catalogo.gestionar'), recibirFoto, fotoController.crear);
module.exports = router;
