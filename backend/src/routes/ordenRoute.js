const express = require('express');
const router = express.Router();
const ordenController = require('../controllers/ordenController');
const pedidoController = require('../controllers/pedidoController');
const impresionController = require('../controllers/impresionController');
const { authenticate } = require('../middlewares/authMiddleware');
const { requierePermiso } = require('../middlewares/permisoMiddleware');

router.use(authenticate);

router.get('/', requierePermiso('ordenes.ver'), ordenController.listar);
router.get('/:id', requierePermiso('ordenes.ver'), ordenController.obtenerPorId);
router.post('/', requierePermiso('ordenes.tomar'), ordenController.crear);

// #36 (RF-18): un solo flujo de cobro. Reemplaza a POST /:id/finalizar y al módulo /pagos
router.get('/:id/cuenta', requierePermiso('ordenes.ver'), ordenController.cuenta);
router.post('/:id/cobros', requierePermiso('ordenes.cobrar'), ordenController.registrarCobro);
router.delete('/:id/cobros/:cobroId', requierePermiso('pagos.anular'), ordenController.anularCobro);

// #38 (RF-55): mover la orden a otra mesa libre y sin reserva próxima
router.post('/:id/mover', requierePermiso('ordenes.tomar'), ordenController.mover);

// #231 (RF-70, ADR-014): entrada por persona y modo de cobro de los juegos de la orden
router.put('/:id/entrada', requierePermiso('ordenes.tomar'), ordenController.cargarEntrada);
router.put('/:id/modo-juegos', requierePermiso('ordenes.tomar'), ordenController.cambiarModoJuegos);

router.delete('/:id', requierePermiso('ordenes.eliminar'), ordenController.eliminar);

// #202 (RF-65): pedido por lote de la PWA del personal, con clave para que un reintento no duplique
router.post('/:id/pedidos', requierePermiso('ordenes.tomar'), pedidoController.registrar);

// #293 (RF-15): historial de impresiones de la comanda, con clave por impresión (ADR-016)
router.get('/:id/impresiones', requierePermiso('ordenes.ver'), impresionController.listar);
router.post('/:id/impresiones', requierePermiso('ordenes.tomar'), impresionController.imprimir);
router.post('/:id/impresiones/desmarcar', requierePermiso('ordenes.tomar'), impresionController.desmarcar);

router.post('/:id/descuento', requierePermiso('ordenes.descontar'), ordenController.aplicarDescuento);
// #249 (D6, D7): canje de Dragomonedas como descuento. Pide los dos permisos: es un descuento y resta monedas
router.post(
    '/:id/canjes',
    requierePermiso('ordenes.descontar'),
    requierePermiso('puntos.canjear'),
    ordenController.canjear
);

router.get('/:id/descuentos', requierePermiso('ordenes.ver'), ordenController.listarDescuentos);
router.delete(
    '/:ordenId/descuento/:descuentoId',
    requierePermiso('ordenes.descontar'),
    ordenController.quitarDescuento
);

router.put('/:id', requierePermiso('ordenes.tomar'), ordenController.actualizarNotas);

module.exports = router;
