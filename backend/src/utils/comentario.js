'use strict';

// Comentario de una línea de la orden ("sin cebolla"), #202. La columna es varchar(255).
const { errorConEstado } = require('./orderUtils');

const LARGO_COMENTARIO = 255;
// La nota de la orden es una columna sin límite (TEXT). Este es técnico, no del negocio (#563).
const LARGO_NOTAS = 1000;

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

// La nota de la orden (PUT /ordenes/:id): un texto, o null para borrarla. Se guarda como llega.
function leerNotas(valor) {
    if (valor !== null && typeof valor !== 'string') throw errorConEstado(400, 'La nota tiene que ser un texto.');
    if (valor !== null && valor.length > LARGO_NOTAS) {
        throw errorConEstado(400, `La nota puede tener como máximo ${LARGO_NOTAS} caracteres.`);
    }
    return valor;
}

module.exports = { LARGO_COMENTARIO, LARGO_NOTAS, normalizarComentario, leerComentario, leerNotas };
