// Se monta en app.js ANTES del express.json() global (#576): cada POST lee su propio cuerpo, después de la
// sesión y el permiso.
const express = require('express');
const router = express.Router();
const sinConexionController = require('../controllers/sinConexionController');
const { authenticate } = require('../middlewares/authMiddleware');
const { requierePermiso } = require('../middlewares/permisoMiddleware');

// Un lote de 100 operaciones con muchas notas pasa los 100 KB por defecto de Express, y rechazarlo
// trabaría las ventas del corte: la caja lo vuelve a mandar igual. Es un límite técnico, el mismo de Nginx
// (client_max_body_size en docs/04_implementacion/despliegue-nube.md): si uno cambia, cambia el otro.
const leerLote = express.json({ limit: '1mb' });
const leerCuerpo = express.json();

router.get('/foto', authenticate, requierePermiso('sin_conexion.usar'), sinConexionController.foto);
// #288: subir la cola de lo hecho sin internet (ADR-016, decisión 7)
router.post('/lotes', authenticate, requierePermiso('sin_conexion.usar'), leerLote, sinConexionController.subirLote);
// #298: la revisión de conflictos y avisos de lo subido (ADR-016, decisión 16). Solo el ADMIN (RN-17).
router.get('/revision', authenticate, requierePermiso('sin_conexion.resolver'), sinConexionController.revision);
router.post(
    '/revision/resolver',
    authenticate,
    requierePermiso('sin_conexion.resolver'),
    leerCuerpo,
    sinConexionController.resolver
);
// #302: volver a aplicar una orden en conflicto, donde decía la caja o en otra orden o mesa
router.post(
    '/revision/reintentar',
    authenticate,
    requierePermiso('sin_conexion.resolver'),
    leerCuerpo,
    sinConexionController.reintentar
);

module.exports = router;
