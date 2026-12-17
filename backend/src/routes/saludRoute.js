const router = require('express').Router();
const sinConexionController = require('../controllers/sinConexionController');

router.get('/', sinConexionController.salud);

module.exports = router;
