'use strict';

// Catálogo público (#218, I-5 del plan de #213): lo que la landing muestra sin sesión, los juegos y el
// menú. Cada campo se copia a mano (lista blanca): un campo que se agregue después a Juego o a Producto
// NO sale a internet hasta que se escriba aquí. Por eso no se devuelve el modelo ni su toJSON.
const { enlacePublico } = require('../utils/enlaceReglas');
const { Juego, Producto, Categoria } = require('../models');

// Solo el nombre de la categoría; sin la tabla intermedia
const conCategorias = { model: Categoria, attributes: ['nombre'], through: { attributes: [] } };

// Orden alfabético estable en español (con tildes y ñ), sin distinguir mayúsculas
const ordenar = new Intl.Collator('es', { sensitivity: 'base' }).compare;

const nombresDe = (entidad) => (entidad.Categoria ?? []).map((categoria) => categoria.nombre).sort(ordenar);

function juegoPublico(juego) {
    return {
        nombre: juego.nombre,
        imagen: juego.imagen,
        enlace: enlacePublico(juego.enlace),
        jugadores_min: juego.jugadores_min,
        jugadores_max: juego.jugadores_max,
        // tiempo_partida es la duración máxima; la mínima es opcional (#216)
        tiempo_min: juego.tiempo_partida_min,
        tiempo_max: juego.tiempo_partida,
        dificultad: juego.dificultad,
        edad_minima: juego.edad_minima,
        generos: nombresDe(juego),
        descripcion: juego.descripcion
    };
}

function itemDelMenu(producto) {
    return {
        // Un producto del menú tiene una categoría; si tuviera varias se usa la primera por orden
        // alfabético para que el resultado no cambie de una consulta a otra. Sin categoría: null.
        categoria: nombresDe(producto)[0] ?? null,
        nombre: producto.nombre,
        disponible: producto.estado !== false,
        descripcion: producto.descripcion,
        // DECIMAL llega como texto ("50.00"): así no pierde decimales y la landing decide cómo mostrarlo
        precio: producto.precio
    };
}

/**
 * Juegos y productos activos (Sequelize ya deja fuera los borrados: los dos modelos son paranoid).
 * RN-13 (P-18): el cliente solo ve juegos activos, también al entrar por QR.
 */
async function obtenerCatalogoPublico() {
    const [juegos, productos] = await Promise.all([
        Juego.findAll({ where: { activado: true }, include: [conCategorias] }),
        Producto.findAll({ where: { activado: true }, include: [conCategorias] })
    ]);

    const menu = productos.map(itemDelMenu).sort((a, b) => {
        // Sin categoría al final; si no, por categoría y por nombre
        if (a.categoria === null || b.categoria === null) {
            if (a.categoria !== b.categoria) return a.categoria === null ? 1 : -1;
        } else if (a.categoria !== b.categoria) {
            return ordenar(a.categoria, b.categoria);
        }
        return ordenar(a.nombre, b.nombre);
    });

    return {
        juegos: juegos.map(juegoPublico).sort((a, b) => ordenar(a.nombre, b.nombre)),
        menu
    };
}

module.exports = { obtenerCatalogoPublico };
