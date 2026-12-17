const { Producto, Categoria, ProductoCategoria, sequelize } = require('../models');
const { verificarCategorias } = require('./categoriaService');
const { normalizarZona } = require('../config/zonasProducto');

function nombreComparable(nombre) {
    return String(nombre).replace(/\s+/gu, '').toLowerCase();
}

// RF-34: basta una categoría en común. Estar agotado no desactiva el producto.
async function validarDuplicado(producto, idsCategorias, transaction, fila) {
    if (producto.activado === false) return;
    if (!idsCategorias) {
        const actuales = await ProductoCategoria.findAll({
            attributes: ['categoria_id'],
            where: { producto_id: producto.id },
            transaction
        });
        idsCategorias = actuales.map((relacion) => relacion.categoria_id);
    }
    if (!idsCategorias.length) return;

    const candidatos = await Producto.findAll({
        attributes: ['id', 'nombre'],
        where: { activado: true, zona: normalizarZona(producto.zona) },
        include: [{ ...conCategorias, attributes: [], where: { id: idsCategorias } }],
        transaction
    });
    const nombre = nombreComparable(producto.nombre);
    if (candidatos.some((otro) => otro.id !== producto.id && nombreComparable(otro.nombre) === nombre)) {
        const ubicacion = fila ? ' en la fila ' + fila : '';
        throw Object.assign(new Error('Producto duplicado' + ubicacion + ': ya existe en esa categoría y zona.'), {
            status: 409
        });
    }
}

// Las categorías van con su tipo (#216): el panel y la landing las separan en géneros y menú
const conCategorias = { model: Categoria, attributes: ['id', 'nombre', 'tipo'], through: { attributes: [] } };

// Solo categorías de tipo PRODUCTO (#216): una de juegos responde 400
async function guardarCategorias(productoId, idsCategorias, transaction) {
    const ids = await verificarCategorias(idsCategorias, 'PRODUCTO', transaction);

    const relaciones = ids.map((categoriaId) => ({
        producto_id: productoId,
        categoria_id: categoriaId
    }));
    if (relaciones.length > 0) await ProductoCategoria.bulkCreate(relaciones, { transaction });
}

// Producto y categorías se guardan juntos: si algo falla no queda un producto a medias (#78)
async function crearProducto(datos, idsCategorias = []) {
    const nuevoProducto = await sequelize.transaction(async (t) => {
        const producto = await Producto.create(datos, { transaction: t });
        await validarDuplicado(producto, idsCategorias || [], t);
        if (idsCategorias) await guardarCategorias(producto.id, idsCategorias, t);
        return producto;
    });

    return await obtenerProductoPorId(nuevoProducto.id);
}

async function listarProductos(categoriaId = null) {
    const includeOption = { ...conCategorias };

    if (categoriaId) {
        includeOption.where = { id: categoriaId };
        includeOption.required = true;
    }

    return await Producto.findAll({
        include: [includeOption],
        order: [['nombre', 'ASC']]
    });
}

async function obtenerProductoPorId(id) {
    return await Producto.findByPk(id, {
        include: [conCategorias]
    });
}

// Si llegan categorías, reemplazan a las anteriores: se borran las relaciones (borrado físico,
// la tabla no es paranoid) y se crean las nuevas, todo en la misma transacción (#78).
async function actualizarProducto(id, datos, idsCategorias) {
    const actualizado = await sequelize.transaction(async (t) => {
        const producto = await Producto.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
        if (!producto) return null;

        const cambios = {};
        for (const campo of ['nombre', 'zona', 'precio', 'imagen', 'descripcion', 'activado']) {
            if (datos[campo] !== undefined) cambios[campo] = datos[campo];
        }
        await producto.update(cambios, { transaction: t });
        await validarDuplicado(producto, idsCategorias, t);

        if (idsCategorias) {
            await ProductoCategoria.destroy({ where: { producto_id: id }, transaction: t });
            await guardarCategorias(id, idsCategorias, t);
        }
        return producto;
    });

    if (!actualizado) return null;
    return await obtenerProductoPorId(id);
}

async function eliminarProducto(id) {
    const producto = await Producto.findByPk(id);
    if (!producto) return null;

    await producto.destroy();
    return true;
}

async function fijarDisponibilidad(id, disponible) {
    const [, productos] = await Producto.update({ estado: disponible }, { where: { id }, returning: true });
    return productos[0];
}

module.exports = {
    validarDuplicado,
    crearProducto,
    listarProductos,
    obtenerProductoPorId,
    actualizarProducto,
    eliminarProducto,
    fijarDisponibilidad
};
