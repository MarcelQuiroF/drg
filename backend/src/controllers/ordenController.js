const AppError = require('../utils/AppError');
const ordenService = require('../services/ordenService');
const cuentaService = require('../services/cuentaService');
const entradaService = require('../services/entradaService');
const httpCodes = require('../utils/httpCodes');

async function crear(req, res, next) {
    try {
        const { mesa_id } = req.body;
        if (!mesa_id) {
            return next(new AppError(httpCodes.BAD_REQUEST.code, 'Se requiere el ID de la mesa.'));
        }

        // #282: con clave, un reintento responde 200 con la misma orden y repetido: true
        // #49: reserva_id es la reserva que el personal confirmó; sin ella, una mesa reservada responde 409
        // #549: primer_item se guarda junto con la orden; si se rechaza, la mesa no se abre
        const { orden, repetido } = await ordenService.crearOrden(mesa_id, req.empleado.id, {
            clave: req.body.clave,
            reservaId: req.body.reserva_id,
            primerItem: req.body.primer_item
        });

        res.status(repetido ? httpCodes.OK.code : httpCodes.CREATED.code).json({
            message: repetido ? 'La orden ya estaba abierta.' : 'Orden abierta exitosamente.',
            orden,
            repetido
        });
    } catch (error) {
        next(error);
    }
}

async function listarDescuentos(req, res, next) {
    try {
        const { id } = req.params;
        const descuentos = await ordenService.obtenerDescuentosPorOrden(id);
        res.status(httpCodes.OK.code).json(descuentos);
    } catch (error) {
        next(error);
    }
}

async function obtenerPorId(req, res, next) {
    try {
        const orden = await ordenService.obtenerOrdenPorId(req.params.id);

        if (!orden) {
            return next(new AppError(httpCodes.NOT_FOUND.code, 'Orden no encontrada.'));
        }

        res.status(httpCodes.OK.code).json(orden);
    } catch (error) {
        next(error);
    }
}

async function aplicarDescuento(req, res, next) {
    try {
        const { id } = req.params;
        const { porcentaje, monto, comentario } = req.body;

        if (!porcentaje && !monto) {
            return next(new AppError(httpCodes.BAD_REQUEST.code, 'Debe enviar un porcentaje o un monto fijo.'));
        }

        // Quién lo aplica sale de la sesión (#39); confirmar: el personal ya vio el aviso de que
        // el descuento supera lo que queda por pagar. #248: item (descuento de una línea) y clave
        // (idempotencia: un reintento con la misma clave responde 200 con repetido: true)
        const { descuento, repetido } = await ordenService.aplicarDescuento(id, {
            porcentaje,
            monto,
            comentario,
            item: req.body.item,
            clave: req.body.clave,
            empleadoId: req.empleado.id,
            confirmar: req.body.confirmar === true
        });

        res.status(httpCodes.OK.code).json({
            message: repetido ? 'El descuento ya estaba aplicado.' : 'Descuento aplicado correctamente.',
            descuento,
            repetido
        });
    } catch (error) {
        next(error);
    }
}

// #249: canje de Dragomonedas como descuento. 201 con el descuento, el canje y el total; un reintento
// con la misma clave, 200 con repetido: true
async function canjear(req, res, next) {
    try {
        const resultado = await ordenService.canjear(req.params.id, req.body ?? {}, req.empleado.id);
        const { repetido } = resultado;
        res.status(repetido ? httpCodes.OK.code : httpCodes.CREATED.code).json({
            message: repetido ? 'El canje ya estaba aplicado.' : 'Canje aplicado correctamente.',
            descuento: resultado.descuento,
            canje: resultado.canje,
            total: resultado.total,
            repetido
        });
    } catch (error) {
        next(error);
    }
}

async function listar(req, res, next) {
    try {
        const filtros = {
            finalizado: req.query.finalizado,
            mesa_id: req.query.mesa_id
        };
        const ordenes = await ordenService.listarOrdenes(filtros);
        res.status(httpCodes.OK.code).json(ordenes);
    } catch (error) {
        next(error);
    }
}

// #36: estado de cuenta (total, pagado, falta, ítems con unidades pagadas y cobros). Con
// ?productos=…&juegos=… agrega lo que pagaría esa selección (seleccion.a_cobrar)
async function cuenta(req, res, next) {
    try {
        res.status(httpCodes.OK.code).json(await cuentaService.estadoDeCuenta(req.params.id, req.query));
    } catch (error) {
        next(error);
    }
}

// #36: lo que paga una persona (todo lo que falta, un monto o sus ítems), o cerrar sin pago
// (pagos: []). Quién lo registra sale de la sesión.
async function registrarCobro(req, res, next) {
    try {
        const resultado = await cuentaService.registrarCobro(req.params.id, req.body, req.empleado.id);
        const { cuenta: estado } = resultado;
        let message;
        // #282: un reintento con la misma clave responde 200 con el cobro de la primera vez
        if (resultado.repetido) message = 'El cobro ya estaba registrado.';
        else if (!resultado.cobro) message = 'Orden cerrada sin pago y mesa liberada.';
        else if (estado.estado === 'COBRADA') message = 'Cobro registrado. ¡Orden cobrada y mesa liberada!';
        else message = `Cobro registrado. Falta Bs ${estado.falta.toFixed(2)}.`;
        const status = resultado.cobro && !resultado.repetido ? httpCodes.CREATED.code : httpCodes.OK.code;
        res.status(status).json({ message, ...resultado });
    } catch (error) {
        next(error);
    }
}

// #36: anular un cobro (sus pagos y sus ítems); reabre la orden si corresponde
async function anularCobro(req, res, next) {
    try {
        const estado = await cuentaService.anularCobro(req.params.id, req.params.cobroId, req.empleado.id);
        res.status(httpCodes.OK.code).json({ message: 'Cobro anulado.', cuenta: estado });
    } catch (error) {
        next(error);
    }
}

async function eliminar(req, res, next) {
    try {
        // #249: quien borra (rol y alcance) decide si puede devolver un canje, y queda en la devolución
        const exito = await ordenService.eliminarOrden(req.params.id, req.empleado);
        if (!exito) return next(new AppError(httpCodes.NOT_FOUND.code, 'Orden no encontrada.'));
        res.status(httpCodes.OK.code).json({ message: 'Orden eliminada.' });
    } catch (error) {
        next(error);
    }
}

async function quitarDescuento(req, res, next) {
    try {
        const { ordenId, descuentoId } = req.params;
        await ordenService.removerDescuento(ordenId, descuentoId, req.empleado);
        res.status(httpCodes.OK.code).json({ message: 'Descuento eliminado.' });
    } catch (error) {
        next(error);
    }
}

async function actualizarNotas(req, res, next) {
    try {
        const { id } = req.params;
        const { notas } = req.body;

        if (notas === undefined) {
            return next(new AppError(httpCodes.BAD_REQUEST.code, "Se requiere el campo 'notas'."));
        }

        // 404 (no existe) y 409 (ya cobrada, #41) llegan como error con estado
        const ordenActualizada = await ordenService.actualizarNotasDeOrden(id, notas);

        res.status(httpCodes.OK.code).json({
            message: 'Notas actualizadas exitosamente.',
            orden: ordenActualizada
        });
    } catch (error) {
        next(error);
    }
}

// #38: mover una orden abierta a otra mesa libre y sin reserva próxima
async function mover(req, res, next) {
    try {
        const orden = await ordenService.moverOrden(req.params.id, req.body.mesa_id);
        res.status(httpCodes.OK.code).json({ message: 'Orden movida.', orden });
    } catch (error) {
        next(error);
    }
}

// #231 (RF-70): cuántas personas pagan entrada, con el total (idempotente, D6)
async function cargarEntrada(req, res, next) {
    try {
        const resultado = await entradaService.cargarPersonas(req.params.id, req.body?.personas);
        res.status(httpCodes.OK.code).json(resultado);
    } catch (error) {
        next(error);
    }
}

// #231 (D7): pasar la orden a cobro por juego, o volver a entrada si empezó así
async function cambiarModoJuegos(req, res, next) {
    try {
        const orden = await entradaService.cambiarModo(req.params.id, req.body?.modo);
        res.status(httpCodes.OK.code).json({
            id: orden.id,
            modo_juegos: orden.modo_juegos,
            precio_entrada: orden.precio_entrada
        });
    } catch (error) {
        next(error);
    }
}

module.exports = {
    crear,
    cargarEntrada,
    cambiarModoJuegos,
    quitarDescuento,
    canjear,
    listar,
    cuenta,
    registrarCobro,
    anularCobro,
    eliminar,
    obtenerPorId,
    listarDescuentos,
    aplicarDescuento,
    actualizarNotas,
    mover
};
