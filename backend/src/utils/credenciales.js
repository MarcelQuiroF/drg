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

async function verificarCredenciales(ci, contrasenia, origen) {
    if (!ci || !contrasenia) return null;
    limite.exigirCupo(origen, ci, 'firma');
    const empleado = await Empleado.findOne({ where: { ci: String(ci).trim(), activo: true } });
    const correcta = empleado ? await bcrypt.compare(String(contrasenia), empleado.contrasenia) : false;
    if (!correcta) {
        limite.registrarFallo(origen, ci);
        const motivo = empleado ? 'contrasenia' : 'ci_desconocida_o_inactivo';
        registrarAcceso('firma', 'fallido', { ...origen, ci, motivo, empleadoId: empleado?.id });
        return null;
    }
    limite.registrarExito(origen, ci);
    return empleado;
}

module.exports = { verificarCredenciales };
