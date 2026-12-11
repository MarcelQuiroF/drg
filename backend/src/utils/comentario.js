'use strict';

// Comentario de una línea de la orden ("sin cebolla"), #202. La columna es varchar(255).
const { errorConEstado } = require('./orderUtils');

const LARGO_COMENTARIO = 255;

// Lo que se guarda: el texto sin espacios a los lados, o null si no hay comentario. '' y null son lo
// mismo (la web manda '' cuando no hay comentario), así dos líneas sin comentario se reconocen iguales.
function normalizarComentario(valor) {
    if (valor === undefined || valor === null) return null;
    const texto = String(valor).trim();
    return texto === '' ? null : texto;
}

// Valida lo que llega de la API: texto (o nada) de hasta 255 caracteres. Si no, 400.
function leerComentario(valor, prefijo = '') {
    if (valor !== undefined && valor !== null && typeof valor !== 'string') {
        throw errorConEstado(400, `${prefijo}El comentario tiene que ser un texto.`);
    }
    const comentario = normalizarComentario(valor);
    if (comentario !== null && comentario.length > LARGO_COMENTARIO) {
        throw errorConEstado(400, `${prefijo}El comentario puede tener como máximo ${LARGO_COMENTARIO} caracteres.`);
    }
    return comentario;
}

module.exports = { LARGO_COMENTARIO, normalizarComentario, leerComentario };
