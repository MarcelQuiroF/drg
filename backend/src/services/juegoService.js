const AppError = require('../utils/AppError');
const { validarEnlace } = require('../utils/enlaceReglas');
const { Juego, Categoria, JuegoCategoria, TamanoJuego, sequelize } = require('../models');
const { obtenerTamanoAsignable } = require('./tamanoJuegoService');
const { verificarCategorias } = require('./categoriaService');

// El tamaño viaja con cada juego (#37): de ahí sale el precio (Juego.toJSON) y el color de la etiqueta
const conTamano = { model: TamanoJuego, as: 'tamano', attributes: ['id', 'nombre', 'precio', 'color', 'activo'] };

// Las categorías van con su tipo (#216): el panel y la landing las separan en géneros y menú
const conCategorias = { model: Categoria, attributes: ['id', 'nombre', 'tipo'], through: { attributes: [] } };

// Reemplaza las categorías del juego por las recibidas (#24): borra las relaciones que sobran y después
// crea las que faltan. No se usa `juego.setCategoria()`: Sequelize borra y crea en paralelo por la
// conexión de la transacción, y pg 9 deja de permitirlo (#498).
// Como juego_categoria ya no tiene borrado lógico (#78), volver a asignar una categoría no choca.
// Solo categorías de tipo JUEGO (#216): una de productos responde 400.
async function guardarCategorias(juego, idsCategorias, transaction) {
    const ids = await verificarCategorias(idsCategorias, 'JUEGO', transaction);
    const actuales = await JuegoCategoria.findAll({
        attributes: ['categoria_id'],
        where: { juego_id: juego.id },
        transaction
    });
    const idsActuales = actuales.map((relacion) => relacion.categoria_id);
    const sobran = idsActuales.filter((id) => !ids.includes(id));
    const faltan = ids.filter((id) => !idsActuales.includes(id));
    if (sobran.length > 0) {
        await JuegoCategoria.destroy({ where: { juego_id: juego.id, categoria_id: sobran }, transaction });
    }
    if (faltan.length > 0) {
        await JuegoCategoria.bulkCreate(
            faltan.map((categoriaId) => ({ juego_id: juego.id, categoria_id: categoriaId })),
            { transaction }
        );
    }
}

// Juego y categorías se guardan juntos: si algo falla no queda un juego a medias (#24).
// El tamaño tiene que existir y estar activo (#37); el precio sale de él.
async function crearJuego(datos, idsCategorias = []) {
    const enlace = validarEnlace(datos.enlace);
    const nuevoJuego = await sequelize.transaction(async (t) => {
        const tamano = await obtenerTamanoAsignable(datos.tamano_id, t);
        const juego = await Juego.create({ ...datos, enlace, tamano_id: tamano.id }, { transaction: t });
        if (idsCategorias) await guardarCategorias(juego, idsCategorias, t);
        return juego;
    });

    return await obtenerJuegoPorId(nuevoJuego.id);
}

async function listarJuegos(categoriaId = null) {
    const includeOption = { ...conCategorias };

    if (categoriaId) {
        includeOption.where = { id: categoriaId };
        includeOption.required = true;
    }

    return await Juego.findAll({
        include: [includeOption, conTamano],
        order: [['nombre', 'ASC']]
    });
}

async function obtenerJuegoPorId(id) {
    return await Juego.findByPk(id, {
        include: [conCategorias, conTamano]
    });
}

// Si llegan categorías, reemplazan a las anteriores; todo en la misma transacción (#24).
// Si llega otro tamaño, tiene que existir y estar activo (#37).
async function actualizarJuego(id, datos, idsCategorias) {
    const actualizado = await sequelize.transaction(async (t) => {
        const juego = await Juego.findByPk(id, { transaction: t });
        if (!juego) return null;

        const cambios = {};
        for (const campo of [
            'nombre',
            'jugadores_min',
            'jugadores_max',
            'imagen',
            'tiempo_partida',
            'activado',
            'descripcion',
            'dificultad',
            'edad_minima',
            'tiempo_partida_min'
        ]) {
            if (datos[campo] !== undefined) cambios[campo] = datos[campo];
        }
        if (datos.enlace !== undefined) cambios.enlace = validarEnlace(datos.enlace);
        if (datos.tamano_id !== undefined) {
            const tamano = await obtenerTamanoAsignable(datos.tamano_id, t);
            cambios.tamano_id = tamano.id;
        }

        await juego.update(cambios, { transaction: t });
        if (idsCategorias) await guardarCategorias(juego, idsCategorias, t);
        return juego;
    });

    if (!actualizado) return null;
    return await obtenerJuegoPorId(id);
}

// Pone en fila las importaciones de juegos (#579): la segunda espera a que la primera termine y entonces
// ve sus juegos. El bloqueo es consultivo: no traba la tabla y se suelta solo al terminar la transacción.
// No va un índice único porque dos juegos con el mismo nombre no están prohibidos.
async function bloquearImportacion(transaction) {
    await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:clave))', {
        replacements: { clave: 'drg:importacion:juegos' },
        transaction
    });
}

async function asignarTamano(ids, tamanoId) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 1000) {
        throw new AppError(400, 'Selecciona entre 1 y 1000 juegos.');
    }
    const normalizados = ids.map((id) => (typeof id === 'string' && /^\d+$/.test(id) ? Number(id) : id));
    if (normalizados.some((id) => !Number.isSafeInteger(id) || id <= 0) || new Set(normalizados).size !== ids.length) {
        throw new AppError(400, 'Los ids de juegos deben ser enteros positivos sin repetir.');
    }

    return sequelize.transaction(async (transaction) => {
        const tamano = await obtenerTamanoAsignable(tamanoId, transaction);
        const where = { id: normalizados };
        const juegos = await Juego.findAll({
            attributes: ['id'],
            where,
            order: [['id', 'ASC']],
            lock: transaction.LOCK.UPDATE,
            transaction
        });
        if (juegos.length !== ids.length) throw new AppError(404, 'Algún juego seleccionado ya no existe.');
        const [actualizados] = await Juego.update({ tamano_id: tamano.id }, { where, transaction });
        return actualizados;
    });
}

async function eliminarJuego(id) {
    const juego = await Juego.findByPk(id);
    if (!juego) return null;

    await juego.destroy();
    return true;
}

async function toggleEstado(id) {
    const juego = await Juego.findByPk(id);
    if (!juego) return null;
    return await juego.update({ activado: !juego.activado });
}

module.exports = {
    asignarTamano,
    bloquearImportacion,
    crearJuego,
    listarJuegos,
    obtenerJuegoPorId,
    actualizarJuego,
    eliminarJuego,
    toggleEstado
};
