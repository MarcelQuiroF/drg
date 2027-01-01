const AppError = require('./AppError');
const { Orden, ContenedorProducto, ContenedorJuego, OrdenDescuento, Cobro, sequelize } = require('../models');
const { Op } = require('sequelize');
const { QueryTypes } = require('sequelize');
const { aCentavos, aBs, textoBs } = require('./dinero');
const { calcularTotales, claveDeLinea, nominal } = require('./totales');

function errorConEstado(status, mensaje) {
    return new AppError(status, mensaje);
}

// Bloquea la fila de la orden (SELECT … FOR UPDATE) hasta que termine la transacción. Toda
// operación que cambia una orden o sus ítems (agregar, cambiar o borrar ítems, descuentos,
// comandas, cobro) lo llama ANTES de leer nada más: así esas operaciones sobre la misma orden
// quedan en fila, una detrás de otra, y cada una ve lo que confirmó la anterior. Sin el bloqueo,
// con READ COMMITTED, dos pedidos simultáneos leían la misma cantidad o calculaban el total sin
// las líneas del otro, y se perdían unidades y cobros (#124). Mismo patrón que la mesa en #45.
//
// Orden de los bloqueos: siempre primero la orden y después sus ítems. Con un orden fijo, dos
// operaciones no pueden quedar esperándose una a la otra (deadlock).
//
// Si `abierta` es true, una orden ya cobrada responde 409. Las demás consultas de la operación
// tienen que usar la misma transacción: si pidieran otra conexión al pool mientras esperan el
// bloqueo, con varios pedidos en fila el pool se agota (lección de #45).
async function bloquearOrden(ordenId, transaction, { abierta = true } = {}) {
    const orden = await Orden.findByPk(ordenId, { transaction, lock: transaction.LOCK.UPDATE });
    if (!orden) throw errorConEstado(404, 'La orden no existe.');
    if (abierta && orden.finalizado) throw errorConEstado(409, 'La orden ya está cobrada y no se puede modificar.');
    return orden;
}

// Convierte un descuento (fila de la base o instancia del modelo) a lo que pide calcularTotales
function descuentoDeTotal(d) {
    const linea = d.contenedor_producto_id
        ? claveDeLinea('producto', d.contenedor_producto_id)
        : d.contenedor_juego_id
          ? claveDeLinea('juego', d.contenedor_juego_id)
          : null;
    return { id: d.id, monto: aCentavos(d.monto || 0), porcentaje: Number(d.porcentaje || 0), linea };
}

// Convierte líneas de productos y de juegos (con precio_unitario y cantidad) a lo que pide calcularTotales
const lineasDeTotal = (productos, juegos) => [
    ...productos.map((l) => ({
        clave: claveDeLinea('producto', l.id),
        precio: aCentavos(l.precio_unitario),
        cantidad: l.cantidad
    })),
    ...juegos.map((l) => ({
        clave: claveDeLinea('juego', l.id),
        precio: aCentavos(l.precio_unitario),
        cantidad: l.cantidad
    }))
];

// Descuentos vigentes de esas órdenes (con orden_id), por id: los quitados tienen deletedAt (en
// descuento y en orden_descuento)
async function descuentosDeOrdenes(ordenIds, transaction) {
    if (ordenIds.length === 0) return [];
    return sequelize.query(
        `SELECT od.orden_id, d.id, d.monto, d.porcentaje, d.comentario,
                d.contenedor_producto_id, d.contenedor_juego_id
         FROM descuento d
         JOIN orden_descuento od ON od.descuento_id = d.id AND od."deletedAt" IS NULL
         WHERE od.orden_id IN (:ordenIds) AND d."deletedAt" IS NULL
         ORDER BY d.id`,
        { replacements: { ordenIds }, type: QueryTypes.SELECT, transaction }
    );
}

const descuentosDeOrden = (ordenId, transaction) => descuentosDeOrdenes([ordenId], transaction);

// Lee las líneas y los descuentos vigentes de la orden y los pasa por el cálculo único (utils/totales.js,
// #248). Devuelve el resultado de calcularTotales (en centavos) más las filas leídas.
// Las consultas van una detrás de otra y no en Promise.all: una transacción es una sola conexión, que
// atiende de a una. En paralelo solo se encolaban, y pg 9 deja de permitirlo (#498).
async function leerTotales(ordenId, transaction) {
    const productos = await ContenedorProducto.findAll({ where: { orden_id: ordenId }, transaction });
    const juegos = await ContenedorJuego.findAll({ where: { orden_id: ordenId }, transaction });
    const descuentos = await descuentosDeOrden(ordenId, transaction);
    const calculo = calcularTotales({
        lineas: lineasDeTotal(productos, juegos),
        descuentos: descuentos.map(descuentoDeTotal)
    });
    return { ...calculo, productos, juegos, descuentos };
}

// Recalcula el total con el precio guardado en cada ítem (precio_unitario), no con el precio
// actual del catálogo: así borrar un producto o cambiarle el precio no cambia lo que se cobra
// en una orden ya abierta (#22, ADR-007). Desde #248 el cálculo es el único de utils/totales.js, en
// centavos: primero los descuentos por ítem, después los generales sobre el subtotal neto (D2).
// Se llama siempre después de bloquearOrden, dentro de la misma transacción.
// Devuelve el total en Bs.
async function actualizarTotalOrden(ordenId, transaction) {
    const orden = await Orden.findByPk(ordenId, { transaction });
    if (!orden) return 0;

    const { total } = await leerTotales(ordenId, transaction);

    // #36: lo pagado nunca supera el total. Con pagos parciales, un descuento o quitar ítems podían
    // dejar la orden con más dinero recibido que su total. Se comprueba aquí, en un solo lugar,
    // porque todas las operaciones que cambian el total terminan llamando a esta función (con la
    // orden bloqueada): si el total nuevo queda por debajo de lo pagado, 409 y la transacción se
    // deshace entera.
    const pagado = await pagadoDeOrden(ordenId, transaction);
    if (total < pagado) {
        const error = errorConEstado(
            409,
            `El total quedaría en ${textoBs(total)} y ya se cobraron ${textoBs(pagado)}: anula un cobro primero.`
        );
        error.datos = { codigo: 'PAGADO_SUPERA_TOTAL', total: aBs(total), pagado: aBs(pagado) };
        throw error;
    }

    await orden.update({ total: aBs(total).toFixed(2) }, { transaction });

    return aBs(total);
}

// Centavos pagados de la orden: las líneas de sus cobros activos (#36). Con la orden bloqueada.
async function pagadoDeOrden(ordenId, transaction) {
    const [{ pagado }] = await sequelize.query(
        `SELECT COALESCE(SUM(t.cantidad), 0) AS pagado
         FROM contenedor_transaccion t
         JOIN cobro c ON c.id = t.cobro_id AND c."deletedAt" IS NULL
         WHERE c.orden_id = :ordenId AND t."deletedAt" IS NULL`,
        { replacements: { ordenId }, type: QueryTypes.SELECT, transaction }
    );
    return aCentavos(pagado);
}

const columnaDeLinea = (linea) =>
    linea instanceof ContenedorProducto ? 'contenedor_producto_id' : 'contenedor_juego_id';

function nombreArea(zona) {
    return zona === 'CAFETERIA' ? 'Cafetería' : 'Cocina';
}

// Unidades de una línea pagadas en la cuenta por ítems (cobros activos). Con la orden bloqueada.
async function unidadesPagadas(linea, transaction) {
    const [{ pagadas }] = await sequelize.query(
        `SELECT COALESCE(SUM(i.cantidad), 0) AS pagadas
         FROM cobro_item i JOIN cobro c ON c.id = i.cobro_id AND c."deletedAt" IS NULL
         WHERE i.${columnaDeLinea(linea)} = :id`,
        { replacements: { id: linea.id }, type: QueryTypes.SELECT, transaction }
    );
    return Number(pagadas);
}

// #36: una unidad pagada en la cuenta por ítems ya es de alguien. No se puede bajar una línea por
// debajo de sus unidades pagadas ni quitarla: el cobro apuntaría a algo que no existe (409).
async function comprobarUnidadesPagadas(linea, nuevaCantidad, transaction) {
    const pagadas = await unidadesPagadas(linea, transaction);
    if (nuevaCantidad < pagadas) {
        const error = errorConEstado(
            409,
            `Ya se cobraron ${pagadas} unidad(es) de este producto o juego: anula ese cobro antes de quitarlas.`
        );
        error.datos = { codigo: 'ITEM_PAGADO', pagadas };
        throw error;
    }
}

// Descuentos propios vigentes de una línea (#248)
async function descuentosDeLinea(linea, transaction) {
    return sequelize.query(
        `SELECT d.id, d.monto, d.porcentaje, d.contenedor_producto_id, d.contenedor_juego_id
         FROM descuento d
         WHERE d.${columnaDeLinea(linea)} = :id AND d."deletedAt" IS NULL
         ORDER BY d.id`,
        { replacements: { id: linea.id }, type: QueryTypes.SELECT, transaction }
    );
}

// #248 (D3): una línea con descuento propio no se quita, ni se baja su cantidad (o sus personas), si su
// descuento quedaría mayor que ella: 409 ITEM_CON_DESCUENTO, "quite primero el descuento". Si se
// recortara en silencio, con un canje el cliente perdería monedas sin recibir el descuento. Un
// porcentaje baja con la línea, así que solo frena quitarla. Con la orden bloqueada.
async function comprobarDescuentosDeLinea(linea, nuevaCantidad, transaction) {
    const propios = await descuentosDeLinea(linea, transaction);
    if (propios.length === 0) return;
    const bruto = aCentavos(linea.precio_unitario) * nuevaCantidad;
    const pedido = propios.reduce((s, d) => s + nominal(descuentoDeTotal(d), bruto), 0);
    if (nuevaCantidad > 0 && pedido <= bruto) return;
    const error = errorConEstado(
        409,
        nuevaCantidad === 0
            ? 'Este producto o juego tiene un descuento propio: quita primero el descuento.'
            : `El descuento propio de este producto o juego (${textoBs(pedido)}) quedaría mayor que su importe (${textoBs(bruto)}): quita primero el descuento.`
    );
    error.datos = { codigo: 'ITEM_CON_DESCUENTO', descuentos: propios.map((d) => d.id) };
    throw error;
}

// #263: la entrada por persona es UNA línea (ADR-014) y no se parte en una nueva como un producto (D3).
// Si sus personas subieran con un descuento propio, las nuevas lo heredarían: un porcentaje crece con la
// línea y un monto en Bs se reparte entre más personas en la cuenta por ítems. Subir: 409
// ITEM_CON_DESCUENTO. Bajar no pasa por aquí (lo cuida comprobarDescuentosDeLinea). Con la orden bloqueada.
async function comprobarQueNoSubeConDescuento(linea, nuevaCantidad, transaction) {
    if (nuevaCantidad <= linea.cantidad) return;
    const propios = await descuentosDeLinea(linea, transaction);
    if (propios.length === 0) return;
    const error = errorConEstado(
        409,
        'La entrada tiene un descuento propio y las personas nuevas lo heredarían: para sumar personas, quita primero el descuento.'
    );
    error.datos = { codigo: 'ITEM_CON_DESCUENTO', descuentos: propios.map((d) => d.id) };
    throw error;
}

// Cobros activos de la orden (#36)
const contarCobros = (ordenId, transaction) => Cobro.count({ where: { orden_id: ordenId }, transaction });

// Unidades de una línea de productos que cocina ya empezó: en preparación, terminadas o entregadas
const unidadesEmpezadas = (linea) =>
    (linea.cantidad_preparando || 0) + (linea.cantidad_terminado || 0) + (linea.cantidad_enviado || 0);

// #44: qué impide quitar una línea entera (DELETE de un producto o un juego). Con la orden bloqueada.
// 1. Unidades pagadas en la cuenta por ítems (#36): el cobro apuntaría a algo que no existe.
// 2. Unidades que cocina ya empezó (solo productos): quitarlas borraba sin rastro algo que ya se
//    preparó o se entregó. Misma regla que bajar la cantidad (#43). ⚠ Valor de prueba, pendiente
//    de definir con el dueño (P-21): si el cliente no lo paga, se hace un descuento con motivo.
// 3. Que no tenga un descuento propio (#248): primero se quita el descuento.
// 4. Que la orden no quede solo con descuentos: un descuento de monto seguiría restando a lo que
//    se pida después, y la caja no puede cerrar una orden sin ítems. Primero se quita el descuento.
// `ignorarEmpezadas` (#288): una línea pedida sin internet entra como entregada (ADR-016, decisión 10)
// porque cocina la trabajó con papel; si la caja la quitó después, también sin internet, es porque no se
// hizo. La caja aplicó ahí la regla de siempre con lo que imprimió; el servidor no la puede volver a mirar.
async function comprobarQueSePuedeQuitar(linea, transaction, { ignorarEmpezadas = false } = {}) {
    await comprobarUnidadesPagadas(linea, 0, transaction);

    if (linea instanceof ContenedorProducto && !ignorarEmpezadas && unidadesEmpezadas(linea) > 0) {
        const empezadas = unidadesEmpezadas(linea);
        const error = errorConEstado(
            409,
            `${nombreArea(linea.Producto.zona)} ya empezó ${empezadas}: no se puede quitar. Si no se van a cobrar, usa Descuento y escribe el motivo.`
        );
        error.datos = { codigo: 'ITEM_EN_PREPARACION', empezadas };
        throw error;
    }

    await comprobarDescuentosDeLinea(linea, 0, transaction); // #248

    const esProducto = linea instanceof ContenedorProducto;
    const otras =
        (await ContenedorProducto.count({
            where: { orden_id: linea.orden_id, ...(esProducto ? { id: { [Op.ne]: linea.id } } : {}) },
            transaction
        })) +
        (await ContenedorJuego.count({
            where: { orden_id: linea.orden_id, ...(esProducto ? {} : { id: { [Op.ne]: linea.id } }) },
            transaction
        }));
    if (otras === 0 && (await OrdenDescuento.count({ where: { orden_id: linea.orden_id }, transaction })) > 0) {
        const error = errorConEstado(
            409,
            'Es el último producto o juego y la orden tiene descuentos: quita primero los descuentos para no dejar la orden solo con ellos.'
        );
        error.datos = { codigo: 'ORDEN_CON_DESCUENTOS' };
        throw error;
    }
}

module.exports = {
    errorConEstado,
    pagadoDeOrden,
    unidadesPagadas,
    comprobarUnidadesPagadas,
    comprobarDescuentosDeLinea,
    comprobarQueNoSubeConDescuento,
    descuentoDeTotal,
    lineasDeTotal,
    descuentosDeOrden,
    descuentosDeOrdenes,
    leerTotales,
    comprobarQueSePuedeQuitar,
    nombreArea,
    unidadesEmpezadas,
    contarCobros,
    bloquearOrden,
    actualizarTotalOrden
};
