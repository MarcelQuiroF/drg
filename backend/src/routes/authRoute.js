const express = require('express');
const router = express.Router();
const authController = require('../controllers/authController');
const { authenticate } = require('../middlewares/authMiddleware');

router.post('/login', authController.loginHandler);
// Solo sesión, sin permiso: cualquiera puede cerrar la suya (docs/03_diseno/permisos.md)
router.post('/logout', authenticate, authController.logoutHandler);

module.exports = router;
