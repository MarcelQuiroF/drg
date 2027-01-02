const { ContenedorJuego, Juego, TamanoJuego, sequelize } = require('../models');
const {
    bloquearOrden,
    actualizarTotalOrden,
    comprobarQueSePuedeQuitar,
    comprobarUnidadesPagadas,
    comprobarDescuentosDeLinea,
    errorConEstado
} = require('../utils/orderUtils');
// El día tiene que estar abierto (#34): candado de la jornada, siempre antes que los demás
const { bloquearDiaAbierto } = require('../utils/jornada');
const { MODOS, TIPOS_DE_LINEA } = require('./entradaService');
const { leerComentario, normalizarComentario } = require('../utils/comentario');
const { leerCantidad } = require('../utils/cantidad');

const { leerClave, huellaDe, errorClaveUsada, conIdempotencia } = require('../utils/idempotencia');

// Igual que con los productos, cada operación bloquea primero la orden (#124).
//
// #282 (ADR-016, decisión 14): con `clave`, un reintento (respuesta perdida, doble clic) responde el
// préstamo que ya se guardó, con `repetido: true`, sin prestar otro. La misma clave con otro juego,
// otra orden, otra cantidad u otro comentario es 409 CLAVE_USADA. Devuelve { linea, repetido }.
async function agregarJuego(recibido) {
    const datos = {
        ...recibido,
        cantidad: leerCantidad(recibido.cantidad),
        comentario: leerComentario(recibido.comentario)
    };
    const clave = leerClave(datos.clave, 'del préstamo');
    const huella = clave
        ? huellaDe({
              orden: Number(datos.orden_id),
              juego: Number(datos.juego_id),
              cantidad: datos.cantidad,
              comentario: datos.comentario
          })
        : null;
    const revisar = (t) => buscarPrestamoRepetido(clave, huella, t);

    return conIdempotencia({
        clave,
        restriccion: 'contenedor_juego_clave_unica',
        revisar,
        trabajo: (t) => prestarJuego(datos, { clave, huella, revisar }, t)
    });
}

const conNombreDelJuego = (id, transaction) =>
    ContenedorJuego.findByPk(id, {
        include: [{ model: Juego, attributes: ['nombre'], paranoid: false }],
        paranoid: false,
        transaction
    });

// Si la clave ya prestó un juego: con lo mismo es un reintento (devuelve ese préstamo, aunque después
// se haya quitado); con otra cosa, 409.
async function buscarPrestamoRepetido(clave, huella, transaction) {
    const linea = await ContenedorJuego.findOne({ where: { clave }, paranoid: false, transaction });
    if (!linea) return null;
    if (linea.huella !== huella) {
        throw errorClaveUsada('Esa clave ya se usó para otro préstamo: vuelve a elegir el juego.');
    }
    return { linea: await conNombreDelJuego(linea.id, transaction), repetido: true };
}

// También presta el primer juego de una orden que se abre en la misma transacción (#549), sin clave propia.
// `datos` llega con la cantidad y el comentario ya validados (agregarJuego y leerPrimerItem).
async function prestarJuego(datos, { clave, huella, revisar }, t) {
    await bloquearDiaAbierto(t);
    // La orden se bloquea aunque esté cobrada: un reintento de un préstamo que ya se guardó responde
    // como reintento aunque la orden se haya cobrado mientras tanto (#282)
    const orden = await bloquearOrden(datos.orden_id, t, { abierta: false });
    if (clave) {
        const repetido = await revisar(t);
        if (repetido) return repetido;
    }
    if (orden.finalizado) throw errorConEstado(409, 'La orden ya está cobrada y no se puede modificar.');

    // #231 (RN-24): en modo entrada los juegos no se prestan sueltos, se cobra la entrada por
    // persona. Lo impide el servidor, no solo el POS. Para prestar, la orden pasa primero a cobro
    // por juego (PUT /ordenes/:id/modo-juegos, D7).
    if (orden.modo_juegos === MODOS.ENTRADA) {
        const error = new Error(
            'La orden cobra la entrada por persona: los juegos no se prestan sueltos. Carga las personas o pasa la orden a cobro por juego.'
        );
        error.status = 409;
        error.datos = { codigo: 'ORDEN_EN_MODO_ENTRADA' };
        throw error;
    }

    // El precio del préstamo es el de su tamaño EN ESTE MOMENTO (#37, ADR-007) y queda guardado en
    // el ítem (#22): si después cambia el precio del tamaño, este préstamo no cambia. Si la mesa
    // pide otro juego después del cambio, ese va al precio nuevo (D4, ⚠ confirmar con el dueño).
    // El tamaño solo se lee: no hace falta bloquearlo. Si el admin cambia el precio en el mismo
    // instante, el préstamo toma el último precio confirmado; los dos resultados son válidos.
    const juego = await Juego.findByPk(datos.juego_id, {
        include: [{ model: TamanoJuego, as: 'tamano', attributes: ['precio'] }],
        transaction: t
    });
    if (!juego) throw errorConEstado(404, 'El juego no existe.');
    if (juego.activado === false) {
        throw errorConEstado(409, `"${juego.nombre}" está desactivado en el catálogo y no se puede agregar.`);
    }
    if (!juego.tamano) {
        // Los juegos del catálogo inicial entran sin tamaño (P-36, #217): hasta que lo tengan, no se prestan gratis.
        // La caja muestra este mensaje (#549), y quien atiende no puede asignar tamaños: dice quién sí
        const error = new Error(
            `"${juego.nombre}" todavía no tiene tamaño, así que no tiene precio y no se puede agregar. El administrador se lo asigna en Productos → Juegos.`
        );
        error.status = 409;
        error.datos = { codigo: 'JUEGO_SIN_TAMANO' };
        throw error;
    }

    const nuevoJuego = await ContenedorJuego.create(
        {
            orden_id: datos.orden_id,
            tipo: TIPOS_DE_LINEA.PRESTAMO,
            juego_id: datos.juego_id,
            precio_unitario: juego.tamano.precio,
            cantidad: datos.cantidad,
            comentario: datos.comentario,

            // Las dos horas del préstamo las pone PostgreSQL (LOCALTIME) en la zona de la conexión,
            // que es la de Bolivia (config.js). Antes hora_inicio salía de la zona del proceso y
            // hora_fin de un Date convertido en UTC: no estaban en la misma zona (#27)
            hora_inicio: sequelize.literal('LOCALTIME(0)'),
            clave,
            huella
        },
        { transaction: t }
    );

    await actualizarTotalOrden(datos.orden_id, t);

    return { linea: await conNombreDelJuego(nuevoJuego.id, t), repetido: false };
}

// Incluye la entrada por persona (#231): tipo = 'ENTRADA' y Juego = null
async function listarPorOrden(ordenId) {
    return await ContenedorJuego.findAll({
        where: { orden_id: ordenId },
        // Un juego borrado del catálogo sigue apareciendo en las órdenes que lo tienen
        include: [{ model: Juego, attributes: ['id', 'nombre', 'imagen', 'tiempo_partida'], paranoid: false }],
        order: [['hora_inicio', 'ASC']]
    });
}

// PUT /ordenes-juegos/:id (#42): cambia la cantidad o el comentario de un préstamo. Nada más: el precio,
// el juego, la orden y las horas no se tocan por aquí (#22).
//
// - La cantidad solo BAJA (o se queda igual). Para más copias se presta otra vez con POST, que crea
//   otra línea con el precio del tamaño de ESE momento (D4 de #37, ⚠ confirmar con el dueño). Si el
//   PUT dejara subir, las copias nuevas se cobrarían al precio viejo guardado en la línea, y además
//   heredarían su descuento propio (el mismo problema que #263 cerró para la entrada). Es la misma
//   regla que ya usa el POS: el "+" crea línea nueva (#251).
// - Bajar no puede dejar la línea por debajo de lo ya pagado en la cuenta por ítems (ITEM_PAGADO, #36)
//   ni de su descuento propio (ITEM_CON_DESCUENTO, #248). Para quitar la línea entera está DELETE.
// - La entrada por persona (tipo ENTRADA) no se cambia aquí, sino con PUT /ordenes/:id/entrada, que
//   cuida sus propias reglas (#231, #263).
//
// Bloqueos, como en todo cambio de dinero: jornada (día abierto, #34) → orden (#124). El ítem se lee
// dos veces: la primera para saber su orden, la segunda ya con la orden bloqueada (pudo cambiar o
// borrarse mientras se esperaba). Devuelve null si no existe.
async function actualizarJuego(id, datos) {
    const { cantidad, comentario } = datos ?? {};
    if (cantidad !== undefined && (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > 2_147_483_647)) {
        throw errorConEstado(
            400,
            'La cantidad debe ser un número entero positivo válido (para quitar el juego, use DELETE).'
        );
    }
    const nuevoComentario = comentario === undefined ? undefined : leerComentario(comentario);

    return await sequelize.transaction(async (t) => {
        await bloquearDiaAbierto(t);
        const encontrado = await ContenedorJuego.findByPk(id, { transaction: t });
        if (!encontrado) return null;
        await bloquearOrden(encontrado.orden_id, t);
        const linea = await ContenedorJuego.findByPk(id, { transaction: t });
        if (!linea) return null;

        if (linea.tipo === TIPOS_DE_LINEA.ENTRADA) {
            const error = errorConEstado(
                409,
                'La entrada por persona se cambia con el número de personas (PUT /ordenes/:id/entrada), no aquí.'
            );
            error.datos = { codigo: 'LINEA_DE_ENTRADA' };
            throw error;
        }

        const cambios = {};
        if (nuevoComentario !== undefined && nuevoComentario !== normalizarComentario(linea.comentario)) {
            cambios.comentario = nuevoComentario;
        }
        if (cantidad !== undefined && cantidad !== linea.cantidad) {
            if (cantidad > linea.cantidad) {
                const error = errorConEstado(
                    409,
                    'La cantidad de un juego solo se puede bajar: para otra copia, presta el juego otra vez (se cobra al precio de hoy).'
                );
                error.datos = { codigo: 'CANTIDAD_SOLO_BAJA', cantidad: linea.cantidad };
                throw error;
            }
            await comprobarUnidadesPagadas(linea, cantidad, t); // #36
            await comprobarDescuentosDeLinea(linea, cantidad, t); // #248 (D3)
            cambios.cantidad = cantidad;
        }

        if (Object.keys(cambios).length > 0) {
            await linea.update(cambios, { transaction: t });
            await actualizarTotalOrden(linea.orden_id, t);
        }

        return await conNombreDelJuego(linea.id, t);
    });
}

async function terminarJuego(id) {
    const item = await ContenedorJuego.findByPk(id);
    if (!item) return null;

    await item.update({ hora_fin: sequelize.literal('LOCALTIME(0)') });
    return await item.reload();
}

async function eliminarJuego(id) {
    return await sequelize.transaction(async (t) => {
        await bloquearDiaAbierto(t);
        const encontrado = await ContenedorJuego.findByPk(id, { transaction: t });
        if (!encontrado) return null;

        const ordenId = encontrado.orden_id;
        await bloquearOrden(ordenId, t);
        // Otra vez, ya con la orden bloqueada: pudo borrarse mientras se esperaba
        const item = await ContenedorJuego.findByPk(id, { transaction: t });
        if (!item) return null;

        await comprobarQueSePuedeQuitar(item, t); // #36, #44
        await item.destroy({ transaction: t });
        await actualizarTotalOrden(ordenId, t);

        return true;
    });
}

module.exports = {
    agregarJuego,
    prestarJuego,
    listarPorOrden,
    actualizarJuego,
    terminarJuego,
    eliminarJuego
};
