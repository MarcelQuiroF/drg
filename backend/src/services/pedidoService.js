'use strict';

// Pedido por lote de la PWA del personal (#202, RF-65, ADR-012).
//
// El mesero arma el pedido de una mesa en el celular y lo envía de una vez a POST /ordenes/:id/pedidos,
// con una `clave` (UUID) que genera el celular al tocar "Enviar" y que reusa en cada reintento.
// - Todo o nada: el pedido y sus líneas se guardan en una sola transacción. Si una línea está mal o un
//   producto no existe, no se guarda ninguna.
// - Idempotencia: si la respuesta no llegó y el celular reintenta con la misma clave y lo mismo, se
//   devuelve el pedido ya guardado (200, `repetido: true`) y no se suma nada. La misma clave en otra
//   orden o con otro contenido no es un reintento: 409 CLAVE_EN_USO. Mismo patrón que las
//   Dragomonedas (#164).
// - Cada línea es una línea NUEVA de la orden (pedido_id), con el precio del catálogo en ese momento
//   (precio_unitario, ADR-007), su comentario y su hora: cocina ve "19:05 · 2 hamburguesas, una sin
//   cebolla" y no un total mezclado con la hora del primer pedido. Las líneas iguales del mismo lote
//   (mismo producto y comentario) se juntan.
//
// Bloqueos, en el orden de todo el backend: jornada (FOR SHARE) → orden (FOR UPDATE). Dos pedidos a la
// misma orden entran uno detrás del otro (#124), y el total se recalcula una vez con la orden bloqueada.

const crypto = require('crypto');
const { Op, UniqueConstraintError } = require('sequelize');
const { ContenedorProducto, Pedido, Producto, sequelize } = require('../models');
const { bloquearDiaAbierto } = require('../utils/jornada');
const { bloquearOrden, actualizarTotalOrden, errorConEstado } = require('../utils/orderUtils');
const { leerComentario } = require('../utils/comentario');
const { MAX_UNIDADES, esCantidadValida } = require('../utils/cantidad');

// Límite técnico, no del negocio (plan de la PWA, §7): cuida que no llegue un pedido enorme. El de unidades por
// línea (MAX_UNIDADES) está en utils/cantidad.js.
const MAX_LINEAS = 30;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RESTRICCION_CLAVE = 'pedido_clave_unica';

function errorConCodigo(status, mensaje, codigo, datos = {}) {
    const error = errorConEstado(status, mensaje);
    error.datos = { codigo, ...datos };
    return error;
}

// ---------------------------------------------------------------------------------------------
// Validación de lo que llega
// ---------------------------------------------------------------------------------------------

function leerOrdenId(valor) {
    const id = Number(valor);
    if (!Number.isSafeInteger(id) || id <= 0) throw errorConEstado(400, 'El id de la orden no es válido.');
    return id;
}

function leerClave(clave) {
    if (typeof clave !== 'string' || !UUID.test(clave)) {
        throw errorConCodigo(
            400,
            'Falta la clave del pedido (un UUID que genera el celular al enviar y reusa al reintentar).',
            'PEDIDO_INVALIDO'
        );
    }
    return clave.toLowerCase();
}

// Valida una línea. `linea` es su posición en la lista que llegó (desde 0); el mensaje la cuenta desde 1.
function leerLinea(datos, linea) {
    const prefijo = `Línea ${linea + 1}: `;
    const invalida = (mensaje) => errorConCodigo(400, prefijo + mensaje, 'LINEA_INVALIDA', { linea });

    if (datos === null || typeof datos !== 'object' || Array.isArray(datos)) {
        throw invalida('cada línea tiene que ser un objeto con producto_id y cantidad.');
    }
    const { producto_id: productoId, cantidad } = datos;
    if (!Number.isSafeInteger(productoId) || productoId <= 0) throw invalida('el producto no es válido.');
    if (!esCantidadValida(cantidad)) {
        throw invalida(`la cantidad tiene que ser un número entero de 1 a ${MAX_UNIDADES}.`);
    }
    let comentario;
    try {
        comentario = leerComentario(datos.comentario, prefijo);
    } catch (error) {
        error.datos = { codigo: 'LINEA_INVALIDA', linea };
        throw error;
    }
    return { producto_id: productoId, cantidad, comentario, linea };
}

// Valida el lote y junta las líneas iguales (mismo producto y comentario). Devuelve las líneas en el
// orden en que llegaron, cada una con la posición de su primera aparición.
function leerLineas(lineas) {
    if (!Array.isArray(lineas) || lineas.length === 0) {
        throw errorConCodigo(400, 'El pedido no tiene líneas.', 'PEDIDO_INVALIDO');
    }
    if (lineas.length > MAX_LINEAS) {
        throw errorConCodigo(400, `Un pedido puede tener como máximo ${MAX_LINEAS} líneas.`, 'PEDIDO_INVALIDO');
    }

    const juntas = new Map();
    lineas.forEach((datos, i) => {
        const linea = leerLinea(datos, i);
        const llave = JSON.stringify([linea.producto_id, linea.comentario]);
        const anterior = juntas.get(llave);
        if (!anterior) {
            juntas.set(llave, linea);
            return;
        }
        anterior.cantidad += linea.cantidad;
        if (anterior.cantidad > MAX_UNIDADES) {
            throw errorConCodigo(
                400,
                `Línea ${i + 1}: con las líneas iguales anteriores pasa de ${MAX_UNIDADES} unidades.`,
                'LINEA_INVALIDA',
                { linea: i }
            );
        }
    });
    return [...juntas.values()];
}

// SHA-256 del contenido, sin importar el orden de las líneas: dice si un reintento trae lo mismo
function calcularHuella(lineas) {
    const contenido = lineas
        .map((l) => [l.producto_id, l.comentario, l.cantidad])
        .sort((a, b) => a[0] - b[0] || String(a[1]).localeCompare(String(b[1])));
    return crypto.createHash('sha256').update(JSON.stringify(contenido)).digest('hex');
}

// ---------------------------------------------------------------------------------------------
// Respuesta
// ---------------------------------------------------------------------------------------------

// El pedido con sus líneas tal como están ahora (si alguien cambió la cantidad o quitó una línea
// después, se ve el cambio)
async function leerPedido(pedidoId, transaction) {
    const pedido = await Pedido.findByPk(pedidoId, {
        include: [
            {
                model: ContenedorProducto,
                as: 'lineas',
                include: [{ model: Producto, attributes: ['id', 'nombre', 'precio', 'zona'], paranoid: false }]
            }
        ],
        order: [[{ model: ContenedorProducto, as: 'lineas' }, 'id', 'ASC']],
        transaction
    });
    return {
        id: pedido.id,
        orden_id: pedido.orden_id,
        empleado_id: pedido.empleado_id,
        clave: pedido.clave,
        createdAt: pedido.createdAt,
        lineas: pedido.lineas.map((l) => l.toJSON())
    };
}

// ---------------------------------------------------------------------------------------------
// Idempotencia
// ---------------------------------------------------------------------------------------------

// Si la clave ya se usó: en la misma orden y con el mismo contenido es un reintento (devuelve lo que
// se guardó, sin sumar nada); en otra orden o con otra cosa, 409.
async function buscarRepetido(clave, ordenId, huella, transaction) {
    const pedido = await Pedido.findOne({ where: { clave }, transaction });
    if (!pedido) return null;
    if (pedido.orden_id !== ordenId || pedido.huella !== huella) {
        throw errorConCodigo(
            409,
            pedido.orden_id !== ordenId
                ? 'Esa clave ya se usó para un pedido de otra mesa: vuelve a armar el pedido.'
                : 'Esa clave ya se usó para otro pedido de esta mesa: revisa la orden antes de volver a enviar.',
            'CLAVE_EN_USO'
        );
    }
    return { pedido: await leerPedido(pedido.id, transaction), repetido: true };
}

// ---------------------------------------------------------------------------------------------
// Registrar
// ---------------------------------------------------------------------------------------------

async function guardarPedido(ordenId, clave, huella, lineas, empleadoId, t, revisar) {
    await bloquearDiaAbierto(t);
    await bloquearOrden(ordenId, t);

    // Si el original estaba en curso para esta orden, este reintento esperó en el bloqueo de la orden
    // y ahora lo ve: responde como reintento en lugar de chocar con la clave única.
    const repetido = await revisar(t);
    if (repetido) return repetido;

    const ids = [...new Set(lineas.map((l) => l.producto_id))];
    const productos = new Map(
        (
            await Producto.findAll({
                where: { id: { [Op.in]: ids } },
                order: [['id', 'ASC']],
                lock: t.LOCK.SHARE,
                transaction: t
            })
        ).map((p) => [p.id, p])
    );
    const faltante = lineas.find((l) => !productos.has(l.producto_id));
    if (faltante) {
        throw errorConCodigo(404, `Línea ${faltante.linea + 1}: el producto no existe.`, 'PRODUCTO_NO_EXISTE', {
            linea: faltante.linea
        });
    }

    // #563: antes se miraba solo si estaba agotado
    const desactivada = lineas.find((l) => productos.get(l.producto_id).activado === false);
    if (desactivada) {
        throw errorConCodigo(
            409,
            `Línea ${desactivada.linea + 1}: el producto está desactivado en el catálogo.`,
            'PRODUCTO_DESACTIVADO',
            { linea: desactivada.linea }
        );
    }

    const agotada = lineas.find((l) => productos.get(l.producto_id).estado === false);
    if (agotada) {
        throw errorConCodigo(409, `Línea ${agotada.linea + 1}: el producto está agotado.`, 'PRODUCTO_AGOTADO', {
            linea: agotada.linea
        });
    }

    const pedido = await Pedido.create(
        { orden_id: ordenId, empleado_id: empleadoId, clave, huella },
        { transaction: t }
    );
    await ContenedorProducto.bulkCreate(
        lineas.map((l) => ({
            orden_id: ordenId,
            producto_id: l.producto_id,
            pedido_id: pedido.id,
            // Precio cobrado: el del catálogo ahora, guardado en la línea (#22, ADR-007)
            precio_unitario: productos.get(l.producto_id).precio,
            cantidad: l.cantidad,
            comentario: l.comentario,
            cantidad_recibido: l.cantidad,
            cantidad_preparando: 0,
            cantidad_terminado: 0,
            cantidad_enviado: 0
        })),
        { transaction: t, validate: true }
    );

    await actualizarTotalOrden(ordenId, t);

    return { pedido: await leerPedido(pedido.id, t), repetido: false };
}

/**
 * Registra un pedido por lote. Devuelve `{ pedido, repetido }`.
 * 1. Antes de bloquear nada busca la clave: un reintento de algo ya guardado responde enseguida, aunque
 *    después se haya cerrado el día o cobrado la orden (el pedido sí se guardó).
 * 2. Después de los bloqueos la vuelve a buscar (ver guardarPedido).
 * 3. Si aun así dos llegan juntos (por ejemplo, la misma clave en dos órdenes), la restricción única
 *    `pedido_clave_unica` hace fallar al segundo: se atrapa y se responde como en el paso 1.
 */
async function registrarPedido(ordenIdRecibido, datos, empleadoId) {
    const ordenId = leerOrdenId(ordenIdRecibido);
    const clave = leerClave(datos?.clave);
    const lineas = leerLineas(datos?.lineas);
    const huella = calcularHuella(lineas);

    const revisar = (t) => buscarRepetido(clave, ordenId, huella, t);
    try {
        return await sequelize.transaction(
            async (t) => (await revisar(t)) || guardarPedido(ordenId, clave, huella, lineas, empleadoId, t, revisar)
        );
    } catch (error) {
        if (error instanceof UniqueConstraintError && error.parent?.constraint === RESTRICCION_CLAVE) {
            const repetido = await sequelize.transaction((t) => revisar(t));
            if (repetido) return repetido;
        }
        throw error;
    }
}

module.exports = { registrarPedido, MAX_LINEAS };
