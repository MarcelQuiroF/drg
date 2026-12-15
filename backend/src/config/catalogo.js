'use strict';

// Listas cerradas del catálogo que agregó #216 para la landing de Alex (ADR-013). Esta es su única
// fuente en el backend; la base repite cada una en un CHECK (migración
// 20261215100000-agregar-campos-catalogo-landing). Si cambia una lista, se cambia aquí y en una
// migración nueva que reemplace el CHECK.

// Dificultad de un juego (RF-37). Son las cuatro que ya usa la landing (landing/src/catalog.ts:
// "Fácil", "Medio", "Medio-difícil", "Difícil"), escritas como constantes. Un juego sin dificultad
// (null) es "por confirmar", como en el Excel de Alex.
const DIFICULTADES_JUEGO = Object.freeze(['FACIL', 'MEDIO', 'MEDIO_DIFICIL', 'DIFICIL']);

// De qué es una categoría (D5 de #213): los géneros de juegos y las categorías del menú comparten la
// tabla categoria, y el tipo evita que "Cartas" aparezca al crear una pizza.
const TIPOS_CATEGORIA = Object.freeze(['JUEGO', 'PRODUCTO']);

// Hasta que el panel mande el tipo (#220), POST /categorias sin tipo crea una de productos.
const TIPO_CATEGORIA_POR_DEFECTO = 'PRODUCTO';

// Largo máximo de la descripción de un juego o de un producto (la más larga del Excel tiene 435).
const LARGO_DESCRIPCION = 1000;

// 'medio difícil', 'Medio-difícil', ' facil ' → 'MEDIO_DIFICIL', 'FACIL'. Solo mayúsculas, tildes,
// espacios y guiones: no adivina sinónimos ("Intermedio" sigue respondiendo 400).
function normalizarConstante(valor) {
    if (valor == null) return valor;
    return String(valor)
        .normalize('NFD')
        .replace(/[̀-ͯ]/g, '')
        .trim()
        .replace(/[\s-]+/g, '_')
        .toUpperCase();
}

module.exports = {
    DIFICULTADES_JUEGO,
    TIPOS_CATEGORIA,
    TIPO_CATEGORIA_POR_DEFECTO,
    LARGO_DESCRIPCION,
    normalizarConstante
};
