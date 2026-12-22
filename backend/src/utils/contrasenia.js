'use strict';

// Política de contraseñas de los empleados (RF-73, #190). Un solo lugar para la API (crear y editar un
// empleado) y para `npm run admin:crear`, así las dos exigen lo mismo.
const LARGO_MINIMO = 8;
// bcrypt solo usa los primeros 72 BYTES: dos contraseñas largas que empiezan igual serían la misma. Se
// cuenta en bytes porque una tilde o una ñ ocupan 2.
const MAXIMO_BYTES = 72;
// La del seed de desarrollo: es pública, porque el repo es público (#188)
const CONTRASENIA_DEL_SEED = 'drg-desarrollo';

const comparable = (texto) => String(texto).trim().toUpperCase();

/** Devuelve por qué no se acepta la contraseña (un texto para mostrar), o null si está bien. */
function problemaDeContrasenia(contrasenia, ci) {
    if (typeof contrasenia !== 'string') return 'La contraseña tiene que ser un texto.';
    // [...texto] cuenta caracteres; .length contaría dos por cada emoji
    if ([...contrasenia].length < LARGO_MINIMO || contrasenia.trim() === '') {
        return `La contraseña debe tener al menos ${LARGO_MINIMO} caracteres.`;
    }
    if (Buffer.byteLength(contrasenia, 'utf8') > MAXIMO_BYTES) {
        return `La contraseña es demasiado larga: hasta ${MAXIMO_BYTES} caracteres (menos si lleva tildes o ñ).`;
    }
    if (contrasenia === CONTRASENIA_DEL_SEED) return 'Esa contraseña es la pública del seed: elige otra.';
    // La CI no es secreta: es lo primero que probaría quien la conoce
    if (ci && comparable(contrasenia) === comparable(ci)) return 'La contraseña no puede ser igual a la CI.';
    return null;
}

module.exports = { problemaDeContrasenia, LARGO_MINIMO, MAXIMO_BYTES, CONTRASENIA_DEL_SEED };
