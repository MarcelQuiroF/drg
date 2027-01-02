const { Op } = require('sequelize');
const { ContenedorProducto, Producto, sequelize } = require('../models');
const {
    bloquearOrden,
    actualizarTotalOrden,
    comprobarUnidadesPagadas,
    comprobarDescuentosDeLinea,
    // Qué impide quitar una línea: unidades pagadas, empezadas en cocina o dejar solo descuentos (#44)
    nombreArea,
    comprobarQueSePuedeQuitar,
    unidadesEmpezadas,
    errorConEstado
} = require('../utils/orderUtils');
// El día tiene que estar abierto (#34): candado de la jornada, siempre antes que los demás
const { bloquearDiaAbierto } = require('../utils/jornada');
const { leerComentario, normalizarComentario } = require('../utils/comentario');
const { leerCantidad } = require('../utils/cantidad');

async function comprobarDisponibilidad(id, t) {
    const producto = await Producto.findByPk(id, { transaction: t, lock: t.LOCK.SHARE });
    if (!producto) throw errorConEstado(404, 'El producto no existe.');
    // #563: la pantalla no lo muestra, pero puede tener abierto el catálogo de antes de desactivarlo
    if (producto.activado === false) {
        throw errorConEstado(409, 'El producto está desactivado en el catálogo y no se puede agregar.');
    }
    if (producto.estado === false) throw errorConEstado(409, 'El producto está agotado.');
    return producto;
}

// Todas las operaciones empiezan bloqueando la orden (bloquearOrden, #124): sin eso, pedidos
// simultáneos del mismo producto perdían unidades y el total quedaba por debajo de lo pedido.
async function agregarItem(datos) {
    return await sequelize.transaction((t) => agregarItemEnTransaccion(datos, t));
}

// Lo mismo, dentro de la transacción de quien llama: abrir una orden con su primer producto (#549)
async function agregarItemEnTransaccion(datos, t) {
    // Solo suma: para bajar está PUT, que cuida lo ya cobrado y lo que cocina empezó (#563)
    const cantidad = leerCantidad(datos.cantidad);
    const comentario = leerComentario(datos.comentario);

    await bloquearDiaAbierto(t);
    await bloquearOrden(datos.orden_id, t);

    const producto = await comprobarDisponibilidad(datos.producto_id, t);

    // Con la orden bloqueada, esta búsqueda ve la línea que haya creado un pedido anterior:
    // ya no se crean dos líneas del mismo producto por pedidos simultáneos (#124).
    // Se suma a la línea que ya tiene el producto con el mismo precio. Si el precio cambió
    // desde que se pidió, las unidades nuevas van en otra línea con el precio nuevo (#22).
    // Desde #202, además, solo a una línea de la web (no de un pedido de la PWA, que guarda su hora)
    // y con el mismo comentario: antes "Hamburguesa normal" se sumaba a "Hamburguesa sin cebolla"
    // y el comentario quedaba para todas. Sin comentario es null o '' (las líneas viejas de la web).
    // Desde #248 (D3), nunca a una línea con un descuento propio: el 50 % de un café no alcanza a los
    // cafés que se piden después. El producto igual va en una línea nueva, sin descuento.
    const itemExistente = await ContenedorProducto.findOne({
        where: {
            orden_id: datos.orden_id,
            producto_id: datos.producto_id,
            precio_unitario: producto.precio,
            pedido_id: null,
            comentario: comentario === null ? { [Op.or]: [null, ''] } : comentario,
            [Op.and]: sequelize.literal(
                'NOT EXISTS (SELECT 1 FROM descuento d WHERE d.contenedor_producto_id = "ContenedorProducto".id AND d."deletedAt" IS NULL)'
            )
        },
        order: [['id', 'ASC']],
        transaction: t
    });

    let itemFinal;

    if (itemExistente) {
        await itemExistente.update(
            {
                cantidad: itemExistente.cantidad + cantidad,
                cantidad_recibido: itemExistente.cantidad_recibido + cantidad
            },
            { transaction: t }
        );

        itemFinal = itemExistente;
    } else {
        itemFinal = await ContenedorProducto.create(
            {
                orden_id: datos.orden_id,
                producto_id: datos.producto_id,
                precio_unitario: producto.precio,
                cantidad,
                comentario,
                cantidad_recibido: cantidad,
                cantidad_preparando: 0,
                cantidad_terminado: 0,
                cantidad_enviado: 0
            },
            { transaction: t }
        );
    }

    await actualizarTotalOrden(datos.orden_id, t);

    return await ContenedorProducto.findByPk(itemFinal.id, {
        include: [{ model: Producto, attributes: ['id', 'nombre', 'precio'], paranoid: false }],
        transaction: t
    });
}

async function listarPorOrden(ordenId) {
    return await ContenedorProducto.findAll({
        where: { orden_id: ordenId },
        include: [
            {
                model: Producto,
                attributes: ['id', 'nombre', 'precio', 'zona', 'imagen'],
                // Un producto borrado del catálogo sigue apareciendo en las órdenes que lo tienen
                paranoid: false
            }
        ],
        order: [['createdAt', 'ASC']]
    });
}

// El ítem se busca dos veces: la primera solo para saber de qué orden es; la segunda, ya con la
// orden bloqueada, para trabajar con la versión que dejó la operación anterior (o ver que la
// borraron mientras se esperaba el bloqueo).
async function buscarItemConOrdenBloqueada(id, t) {
    const item = await ContenedorProducto.findByPk(id, { transaction: t });
    if (!item) return null;
    await bloquearOrden(item.orden_id, t);
    return await ContenedorProducto.findByPk(id, {
        transaction: t,
        include: [{ model: Producto, attributes: ['zona'], paranoid: false }]
    });
}

function calcularCantidadRecibida(item, cantidad) {
    const empezadas = unidadesEmpezadas(item);
    if (cantidad < empezadas) {
        const error = errorConEstado(
            409,
            `${nombreArea(item.Producto.zona)} ya empezó ${empezadas}: la cantidad no puede ser menor.`
        );
        error.datos = { codigo: 'ITEM_EN_PREPARACION', empezadas };
        throw error;
    }
    return cantidad - empezadas;
}

async function actualizarItem(id, datos) {
    return await sequelize.transaction(async (t) => {
        await bloquearDiaAbierto(t);
        const item = await buscarItemConOrdenBloqueada(id, t);
        if (!item) return null;

        const { cantidad, comentario } = datos ?? {};
        const cambios = {};
        if (comentario !== undefined) {
            const nuevo = leerComentario(comentario);
            // #202: el comentario solo cambia mientras ninguna unidad empezó. Si cocina ya está haciendo
            // el plato, lo hace con el comentario anterior: lo que haga falta va en otra línea.
            // ⚠ Propuesta del plan de la PWA (D5), pendiente de definir con el dueño.
            if (nuevo !== normalizarComentario(item.comentario)) {
                const empezadas = unidadesEmpezadas(item);
                if (empezadas > 0) {
                    const error = errorConEstado(
                        409,
                        `${nombreArea(item.Producto.zona)} ya empezó ${empezadas}: la nota ya no se puede cambiar. Si hace falta, pide otro con la nota nueva.`
                    );
                    error.datos = { codigo: 'ITEM_EN_PREPARACION', empezadas };
                    throw error;
                }
                cambios.comentario = nuevo;
            }
        }
        if (cantidad !== undefined) {
            if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > 2_147_483_647) {
                throw errorConEstado(400, 'La cantidad debe ser un número entero positivo válido.');
            }
            if (cantidad > item.cantidad) await comprobarDisponibilidad(item.producto_id, t);
            if (cantidad !== item.cantidad) cambios.cantidad_recibido = calcularCantidadRecibida(item, cantidad);
            // #36: no por debajo de las unidades ya pagadas en la cuenta por ítems
            await comprobarUnidadesPagadas(item, cantidad, t);
            // #248 (D3): ni por debajo de su descuento propio
            await comprobarDescuentosDeLinea(item, cantidad, t);
            cambios.cantidad = cantidad;
        }
        await item.update(cambios, { transaction: t });

        await actualizarTotalOrden(item.orden_id, t);

        const datosItem = item.toJSON();
        delete datosItem.Producto;
        return datosItem;
    });
}

async function eliminarItem(id) {
    return await sequelize.transaction(async (t) => {
        await bloquearDiaAbierto(t);
        const item = await buscarItemConOrdenBloqueada(id, t);
        if (!item) return null;

        const ordenId = item.orden_id;
        await comprobarQueSePuedeQuitar(item, t); // #36, #44
        await item.destroy({ transaction: t });

        await actualizarTotalOrden(ordenId, t);

        return true;
    });
}

module.exports = {
    agregarItem,
    agregarItemEnTransaccion,
    listarPorOrden,
    actualizarItem,
    eliminarItem
};
