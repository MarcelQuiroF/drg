const { ContenedorJuego, Juego, TamanoJuego, sequelize } = require('../models');
const { bloquearOrden, actualizarTotalOrden, comprobarQueSePuedeQuitar } = require('../utils/orderUtils');
// El día tiene que estar abierto (#34): candado de la jornada, siempre antes que los demás
const { bloquearDiaAbierto } = require('../utils/jornada');

// Igual que con los productos, cada operación bloquea primero la orden (#124).
async function agregarJuego(datos) {
    return await sequelize.transaction(async (t) => {
        await bloquearDiaAbierto(t);
        await bloquearOrden(datos.orden_id, t);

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
                juego_id: datos.juego_id,
                precio_unitario: juego.tamano.precio,
                cantidad: datos.cantidad,
                comentario: datos.comentario,

                // Las dos horas del préstamo las pone PostgreSQL (LOCALTIME) en la zona de la conexión,
                // que es la de Bolivia (config.js). Antes hora_inicio salía de la zona del proceso y
                // hora_fin de un Date convertido en UTC: no estaban en la misma zona (#27)
                hora_inicio: sequelize.literal('LOCALTIME(0)')
            },
            { transaction: t }
        );

        await actualizarTotalOrden(datos.orden_id, t);

        return await ContenedorJuego.findByPk(nuevoJuego.id, {
            include: [{ model: Juego, attributes: ['nombre'], paranoid: false }],
            transaction: t
        });
    });
}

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
