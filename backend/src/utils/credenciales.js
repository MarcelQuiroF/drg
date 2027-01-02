'use strict';

// Comprueba un CI y una contraseña de un empleado ACTIVO, sin abrir una sesión. Lo usan la firma
// del supervisor (confirmar y anular asistencias) y la llegada del propio empleado (RF-43, #30).
// Devuelve el empleado o null: quien llama decide el mensaje y el código (403, ver #26).
// Limita los intentos fallidos por IP y por CI (#174): si ya se agotaron lanza un 429 sin mirar la
// contraseña. `origen` sale de `origenDe(req)`.
const bcrypt = require('bcrypt');
const { Empleado } = require('../models');
const limite = require('./limiteDeCredenciales');
const { registrarAcceso } = require('./registroDeAccesos');
const { normalizarCi } = require('./ci');
const { errorConEstado } = require('./orderUtils');
const { MAXIMO_BYTES } = require('./contrasenia');

const MAXIMO_CI = 20; // como la columna empleado.ci

// Lo que no puede ser una CI o una contraseña se rechaza con 400 antes de consultar la base, llamar a bcrypt o
// contar un intento (#193): no se probó ninguna contraseña. El largo de la CI se mide ya normalizada, como se
// guarda (#571): un espacio que agrega el teclado no cuenta.
function exigirFormatoDeCredenciales(ci, contrasenia) {
    if (typeof ci !== 'string' || typeof contrasenia !== 'string') {
        throw errorConEstado(400, 'El CI y la contraseña tienen que ser texto.');
    }
    const normalizada = normalizarCi(ci);
    if (normalizada === null) throw errorConEstado(400, 'El CI es obligatorio.');
    // [...texto] cuenta caracteres, como varchar(20); la contraseña va en bytes porque bcrypt solo usa los primeros 72
    if ([...normalizada].length > MAXIMO_CI) {
        throw errorConEstado(400, `El CI tiene como máximo ${MAXIMO_CI} caracteres.`);
    }
    if (Buffer.byteLength(contrasenia, 'utf8') > MAXIMO_BYTES) {
        throw errorConEstado(400, 'La contraseña es demasiado larga.');
    }
}

async function verificarCredenciales(ci, contrasenia, origen) {
    if (!ci || !contrasenia) return null;
    exigirFormatoDeCredenciales(ci, contrasenia);
    limite.exigirCupo(origen, ci, 'firma');
    const empleado = await Empleado.findOne({ where: { ci: normalizarCi(ci), activo: true } });
    const correcta = empleado ? await bcrypt.compare(contrasenia, empleado.contrasenia) : false;
    if (!correcta) {
        limite.registrarFallo(origen, ci);
        const motivo = empleado ? 'contrasenia' : 'ci_desconocida_o_inactivo';
        registrarAcceso('firma', 'fallido', { ...origen, ci, motivo, empleadoId: empleado?.id });
        return null;
    }
    limite.registrarExito(origen, ci);
    return empleado;
}

module.exports = { verificarCredenciales, exigirFormatoDeCredenciales };
