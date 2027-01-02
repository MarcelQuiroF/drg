const { QueryTypes } = require('sequelize');
const { Producto, Categoria, ProductoCategoria, sequelize } = require('../models');
const { verificarCategorias } = require('./categoriaService');
const { normalizarZona } = require('../config/zonasProducto');
const { soloCampos } = require('../utils/soloCampos');

// `estado` (agotado) no está: se cambia con la ruta de disponibilidad
const CAMPOS = ['nombre', 'zona', 'precio', 'imagen', 'descripcion', 'activado'];

// Cómo se decide que dos productos se llaman igual (RF-34, #273): sin mayúsculas, sin tildes (también
// la de la ñ) y sin espacios. 'Té frío', 'TE FRIO' y 'Tefrío' son el mismo nombre. Es la única
// comparación de nombres de productos: la usan la validación y la clave del bloqueo.
function nombreComparable(nombre) {
    return String(nombre)
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/gu, '')
        .replace(/\s+/gu, '')
        .toLowerCase();
}

// Dos pedidos con la misma zona y el mismo nombre comparable dan la misma clave
function claveBloqueo({ nombre, zona }) {
    return `drg:producto:${normalizarZona(zona)}:${nombreComparable(nombre)}`;
}

// Bloqueo consultivo de PostgreSQL por zona + nombre (#273). Sin él, dos altas simultáneas del mismo
// producto validan a la vez, ninguna ve a la otra (todavía no confirmó) y las dos guardan. Con él, la
// segunda espera a que la primera termine y entonces sí la ve. No va un índice único porque la regla
// depende de las categorías (tabla producto_categoria). El bloqueo no traba ninguna tabla, solo a quien
// pida la misma clave, y se suelta solo al terminar la transacción. Se toman en orden de hash (lo que
// PostgreSQL bloquea) para que dos importaciones con los mismos nombres en distinto orden no se esperen
// una a la otra (deadlock).
async function bloquearNombres(productos, transaction) {
    const claves = [...new Set(productos.map(claveBloqueo))];
    if (!claves.length) return;
    const hashes = await sequelize.query(
        'SELECT DISTINCT hashtext(clave) AS hash FROM unnest(ARRAY[:claves]::text[]) AS clave ORDER BY hash',
        { replacements: { claves }, type: QueryTypes.SELECT, transaction }
    );
    for (const { hash } of hashes) {
        await sequelize.query('SELECT pg_advisory_xact_lock(:hash)', { replacements: { hash }, transaction });
    }
}

// RF-34: basta una categoría en común. Estar agotado no desactiva el producto. Quien llama ya tomó el
// bloqueo de bloquearNombres para ese nombre y zona, en la misma transacción.
async function validarDuplicado(producto, idsCategorias, transaction, fila) {
    if (producto.activado === false || !idsCategorias.length) return;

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

// Al editar se valida solo si el cambio puede crear un duplicado nuevo (#273): sigue activo y se
// reactivó, cambió el nombre comparable o la zona, o ganó una categoría. Así, cambiar solo el precio o
// la imagen de un duplicado que ya estaba en la base no responde 409.
function puedeDuplicar(antes, producto, categoriasAntes, idsCategorias) {
    if (producto.activado === false) return false;
    return (
        antes.activado === false ||
        nombreComparable(antes.nombre) !== nombreComparable(producto.nombre) ||
        antes.zona !== producto.zona ||
        idsCategorias.some((id) => !categoriasAntes.includes(id))
    );
}

// Las categorías van con su tipo (#216): el panel y la landing las separan en géneros y menú
const conCategorias = { model: Categoria, attributes: ['id', 'nombre', 'tipo'], through: { attributes: [] } };

// Recibe ids ya revisados por verificarCategorias (existen y son de tipo PRODUCTO, #216)
async function guardarCategorias(productoId, ids, transaction) {
    const relaciones = ids.map((categoriaId) => ({
        producto_id: productoId,
        categoria_id: categoriaId
    }));
    if (relaciones.length > 0) await ProductoCategoria.bulkCreate(relaciones, { transaction });
}

// Producto y categorías se guardan juntos: si algo falla no queda un producto a medias (#78)
async function crearProducto(datos, idsCategorias = []) {
    const nuevoProducto = await sequelize.transaction(async (t) => {
        // Solo categorías de tipo PRODUCTO (#216): una de juegos responde 400
        const ids = await verificarCategorias(idsCategorias || [], 'PRODUCTO', t);
        await bloquearNombres([datos], t);
        const producto = await Producto.create(soloCampos(datos, CAMPOS), { transaction: t });
        await validarDuplicado(producto, ids, t);
        await guardarCategorias(producto.id, ids, t);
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

        const ids = idsCategorias ? await verificarCategorias(idsCategorias, 'PRODUCTO', t) : null;
        const antes = { nombre: producto.nombre, zona: producto.zona, activado: producto.activado };
        const categoriasAntes = (
            await ProductoCategoria.findAll({
                attributes: ['categoria_id'],
                where: { producto_id: id },
                transaction: t
            })
        ).map((relacion) => relacion.categoria_id);

        await producto.update(soloCampos(datos, CAMPOS), { transaction: t });

        // Sin categorías en el cuerpo, se comparan las actuales
        const categoriasDespues = ids ?? categoriasAntes;
        if (puedeDuplicar(antes, producto, categoriasAntes, categoriasDespues)) {
            await bloquearNombres([producto], t);
            await validarDuplicado(producto, categoriasDespues, t);
        }

        if (ids) {
            await ProductoCategoria.destroy({ where: { producto_id: id }, transaction: t });
            await guardarCategorias(id, ids, t);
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
    bloquearNombres,
    validarDuplicado,
    crearProducto,
    listarProductos,
    obtenerProductoPorId,
    actualizarProducto,
    eliminarProducto,
    fijarDisponibilidad
};
