const AppError = require('../utils/AppError');
const { Categoria } = require('../models');
const { TIPOS_CATEGORIA, TIPO_CATEGORIA_POR_DEFECTO, normalizarConstante } = require('../config/catalogo');

const errorDeDatos = (mensaje) => new AppError(400, mensaje);

const DE_QUE_ES = { JUEGO: 'de juegos', PRODUCTO: 'de productos' };

function validarNombre(nombre) {
    if (typeof nombre !== 'string' || !nombre.trim()) throw errorDeDatos('El nombre es obligatorio.');
    return nombre.trim();
}

// Un nombre repetido dentro del mismo tipo (sin distinguir mayúsculas ni espacios de los bordes) lo
// rechaza el índice único categoria_nombre_unico, y errorHandler responde 409, también si dos pedidos
// llegan a la vez (#56, #274). Una misma palabra sí puede ser categoría de juegos y de productos.
async function crearCategoria({ nombre, tipo }) {
    nombre = validarNombre(nombre);
    return await Categoria.create({ nombre, tipo: tipo ?? TIPO_CATEGORIA_POR_DEFECTO });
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

// Solo cambia el nombre: el tipo no se edita. El nombre repetido lo rechaza el índice (409).
async function actualizarCategoria(id, { nombre }) {
    nombre = validarNombre(nombre);
    const categoria = await Categoria.findByPk(id);
    if (!categoria) return null;
    return await categoria.update({ nombre });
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
