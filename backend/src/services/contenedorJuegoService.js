const { ContenedorJuego, Juego, TamanoJuego, sequelize } = require('../models');
const {
    bloquearOrden,
    actualizarTotalOrden,
    comprobarQueSePuedeQuitar,
    errorConEstado
} = require('../utils/orderUtils');
// El día tiene que estar abierto (#34): candado de la jornada, siempre antes que los demás
const { bloquearDiaAbierto } = require('../utils/jornada');
const { MODOS, TIPOS_DE_LINEA } = require('./entradaService');

const { leerClave, huellaDe, errorClaveUsada, conIdempotencia } = require('../utils/idempotencia');

// Igual que con los productos, cada operación bloquea primero la orden (#124).
//
// #282 (ADR-016, decisión 14): con `clave`, un reintento (respuesta perdida, doble clic) responde el
// préstamo que ya se guardó, con `repetido: true`, sin prestar otro. La misma clave con otro juego,
// otra orden, otra cantidad u otro comentario es 409 CLAVE_USADA. Devuelve { linea, repetido }.
async function agregarJuego(datos) {
    const clave = leerClave(datos.clave, 'del préstamo');
    const huella = clave
        ? huellaDe({
              orden: Number(datos.orden_id),
              juego: Number(datos.juego_id),
              cantidad: Number(datos.cantidad),
              comentario: datos.comentario ?? null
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
        throw errorClaveUsada('Esa clave ya se usó para otro préstamo: vuelva a elegir el juego.');
    }
    return { linea: await conNombreDelJuego(linea.id, transaction), repetido: true };
}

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
            'La orden cobra la entrada por persona: los juegos no se prestan sueltos. Cargue las personas o pase la orden a cobro por juego.'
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
    if (!juego) throw new Error('El juego no existe.');
    if (!juego.tamano) {
        // No debería pasar después de la migración de #37, pero un juego sin tamaño no se presta gratis
        const error = new Error(`El juego "${juego.nombre}" no tiene tamaño: asígnele uno en el catálogo.`);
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

async function terminarJuego(id) {
    const item = await ContenedorJuego.findByPk(id);
    if (!item) return null;

    await item.update({ hora_fin: sequelize.literal('LOCALTIME(0)') });
    return await item.reload();
}

async function eliminarJuego(id) {
    return await sequelize.transaction(async (t) => {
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
    listarPorOrden,
    terminarJuego,
    eliminarJuego
};
