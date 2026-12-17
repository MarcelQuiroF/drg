const { Op } = require('sequelize');
const { Categoria, sequelize } = require('../models');
const { TIPOS_CATEGORIA, TIPO_CATEGORIA_POR_DEFECTO, normalizarConstante } = require('../config/catalogo');

const errorDeDatos = (mensaje) => Object.assign(new Error(mensaje), { status: 400 });

const DE_QUE_ES = { JUEGO: 'de juegos', PRODUCTO: 'de productos' };

function validarNombre(nombre) {
    if (typeof nombre !== 'string' || !nombre.trim()) throw errorDeDatos('El nombre es obligatorio.');
    return nombre.trim();
}

async function verificarNombre(nombre, transaction, id) {
    const normalizado = sequelize.fn('lower', sequelize.fn('btrim', sequelize.col('nombre')));
    const repetida = await Categoria.findOne({
        where: {
            [Op.and]: [sequelize.where(normalizado, nombre.toLowerCase())],
            ...(id !== undefined && { id: { [Op.ne]: id } })
        },
        transaction
    });
    if (repetida) throw Object.assign(new Error('Ya existe una categoría con ese nombre.'), { status: 409 });
}

// Sin índice único, se serializan las escrituras antes de buscar duplicados, incluso si aún no hay filas.
async function conBloqueoDeCategorias(operacion) {
    return sequelize.transaction(async (transaction) => {
        await sequelize.query('LOCK TABLE categoria IN SHARE ROW EXCLUSIVE MODE', { transaction });
        return operacion(transaction);
    });
}

async function crearCategoria({ nombre, tipo }) {
    nombre = validarNombre(nombre);
    return conBloqueoDeCategorias(async (transaction) => {
        await verificarNombre(nombre, transaction);
        return Categoria.create({ nombre, tipo: tipo ?? TIPO_CATEGORIA_POR_DEFECTO }, { transaction });
    });
}

// Con tipo filtra (?tipo=JUEGO para los géneros, ?tipo=PRODUCTO para el menú); sin tipo, todas
async function listarCategorias(tipo) {
    if (tipo === undefined) return await Categoria.findAll();

    const normalizado = normalizarConstante(tipo);
    if (!TIPOS_CATEGORIA.includes(normalizado)) {
        throw errorDeDatos(`El tipo tiene que ser ${TIPOS_CATEGORIA.join(' o ')}.`);
    }
    return await Categoria.findAll({ where: { tipo: normalizado } });
}

// Revisa las categorías que se van a asignar a un juego (tipo JUEGO) o a un producto (tipo
// PRODUCTO): todas tienen que existir y ser de ese tipo, si no responde 400 (#24, #78, #216).
// Devuelve los ids sin repetir (un id repetido chocaría con la clave primaria de la tabla intermedia).
async function verificarCategorias(idsCategorias, tipo, transaction) {
    const ids = [...new Set(idsCategorias.map(Number))];
    const categorias = await Categoria.findAll({
        where: { id: ids },
        attributes: ['id', 'nombre', 'tipo'],
        transaction
    });
    if (categorias.length !== ids.length) throw errorDeDatos('Alguna de las categorías no existe.');

    const ajena = categorias.find((c) => c.tipo !== tipo);
    if (ajena) {
        const de = tipo === 'JUEGO' ? 'un juego' : 'un producto';
        throw errorDeDatos(
            `La categoría "${ajena.nombre}" es ${DE_QUE_ES[ajena.tipo]}: ${de} solo puede tener categorías ${DE_QUE_ES[tipo]}.`
        );
    }
    return ids;
}

async function obtenerCategoriaPorId(id) {
    return await Categoria.findByPk(id);
}

async function actualizarCategoria(id, { nombre }) {
    nombre = validarNombre(nombre);
    return conBloqueoDeCategorias(async (transaction) => {
        const categoria = await Categoria.findByPk(id, { transaction, lock: transaction.LOCK.UPDATE });
        if (!categoria) return null;
        await verificarNombre(nombre, transaction, categoria.id);
        return categoria.update({ nombre }, { transaction });
    });
}

async function eliminarCategoria(id) {
    const categoria = await Categoria.findByPk(id);
    if (!categoria) return null;

    await categoria.destroy();
    return true;
}

module.exports = {
    crearCategoria,
    listarCategorias,
    verificarCategorias,
    obtenerCategoriaPorId,
    actualizarCategoria,
    eliminarCategoria
};
