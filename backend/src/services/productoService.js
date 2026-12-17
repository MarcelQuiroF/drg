const { Producto, Categoria, ProductoCategoria, sequelize } = require('../models');
const { verificarCategorias } = require('./categoriaService');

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
        const producto = await Producto.findByPk(id, { transaction: t });
        if (!producto) return null;

        const cambios = {};
        for (const campo of ['nombre', 'zona', 'precio', 'imagen', 'descripcion', 'activado']) {
            if (datos[campo] !== undefined) cambios[campo] = datos[campo];
        }
        await producto.update(cambios, { transaction: t });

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
    crearProducto,
    listarProductos,
    obtenerProductoPorId,
    actualizarProducto,
    eliminarProducto,
    fijarDisponibilidad
};
