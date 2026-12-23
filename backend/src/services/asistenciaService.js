'use strict';

// Confirmar y anular llegadas, y quitar descuentos (RF-43, RF-44, RN-09, RN-10, #30, #331).
const { Op } = require('sequelize');
const { Asistencia, Empleado, Jornada, sequelize } = require('../models');
const { empleadoTienePermiso } = require('../config/permisos');
const { verificarCredenciales } = require('../utils/credenciales');
const { registrarAcceso } = require('../utils/registroDeAccesos');
const { errorConEstado } = require('../utils/orderUtils');
const { fechaLocal, inicioDelDia } = require('../utils/fechas');
const { DESCUENTO_SIN_LLEGADA } = require('../utils/atraso');
const reloj = require('../utils/reloj');

const PERMISO = 'asistencia.aprobar';

// Quien firma presta sus credenciales, no su sesión: 403 y no 401, porque la sesión de la caja sigue
// siendo válida (#26). El permiso puede venir del rol o de la excepción del empleado (ADR-017).
async function firmaDeSupervisor({ ci, contrasenia } = {}, origen) {
    const supervisor = await verificarCredenciales(ci, contrasenia, origen);
    if (supervisor && empleadoTienePermiso(supervisor, PERMISO)) return supervisor;
    if (supervisor) {
        registrarAcceso('firma', 'denegado', {
            ...origen,
            empleadoId: supervisor.id,
            permiso: PERMISO,
            motivo: 'rol'
        });
    }
    throw errorConEstado(403, 'Credenciales inválidas o sin permiso para autorizar asistencias.');
}

function idValido(id) {
    const numero = Number(id);
    if (!Number.isSafeInteger(numero) || numero <= 0) throw errorConEstado(400, 'El id de la asistencia no es válido.');
    return numero;
}

const noEncontrada = () => errorConEstado(404, 'Asistencia no encontrada.');

// Las llegadas sin confirmar desde el comienzo del día `fecha` (de Bolivia), con el nombre del empleado
function pendientesDesde(fecha, opciones = {}) {
    return Asistencia.findAll({
        where: { aprobado: false, fecha_hora_llegada: { [Op.gte]: inicioDelDia(fecha) } },
        include: [{ model: Empleado, attributes: ['id', 'nombre'], paranoid: false }],
        order: [['id', 'ASC']],
        ...opciones
    });
}

const resumenDe = ({ id, estado, fecha_hora_llegada, Empleado: empleado }) => ({
    id,
    estado,
    fecha_hora_llegada,
    empleado: { id: empleado.id, nombre: empleado.nombre }
});

// Confirma TODAS las llegadas pendientes con una firma (RF-43). Son las mismas que avisa el cierre: desde
// la fecha del día abierto, así que a la 01:00 todavía entran las de anoche. Sin un día abierto, las de hoy.
async function confirmarPendientes(firma = {}, origen) {
    if (!firma.ci || !firma.contrasenia) {
        throw errorConEstado(400, 'Para confirmar las llegadas hay que escribir el CI y la contraseña.');
    }
    // Fuera de la transacción: bcrypt tarda y no conviene tener filas bloqueadas mientras tanto
    const supervisor = await firmaDeSupervisor(firma, origen);
    return sequelize.transaction(async (transaction) => {
        const abierta = await Jornada.findOne({ where: { cerrada_en: null }, transaction });
        // FOR UPDATE: una anulación o otra confirmación a la vez espera, y al seguir ve cómo quedó la fila
        const pendientes = await pendientesDesde(abierta?.fecha ?? fechaLocal(), {
            transaction,
            lock: { level: transaction.LOCK.UPDATE, of: Asistencia }
        });
        await Asistencia.update(
            { aprobado: true, aprobada_por: supervisor.id, aprobada_en: reloj.ahora() },
            { where: { id: pendientes.map((a) => a.id) }, transaction }
        );
        return pendientes.map(resumenDe);
    });
}

// Anular (RN-09, #30): no se borra, queda con deletedAt y quién la anuló. Una confirmada solo se anula con
// la firma de alguien que autoriza; si no, la doble verificación no serviría de nada (A4).
async function anular(id, firma, sesion, origen) {
    const asistenciaId = idValido(id);
    const previa = await Asistencia.findByPk(asistenciaId);
    if (!previa) throw noEncontrada();
    const faltaFirma = () =>
        errorConEstado(400, 'La asistencia ya está confirmada: para anularla hace falta la firma de quien autoriza.');

    let supervisor = null;
    if (previa.aprobado) {
        if (!firma?.ci || !firma?.contrasenia) throw faltaFirma();
        supervisor = await firmaDeSupervisor(firma, origen);
    }
    await sequelize.transaction(async (transaction) => {
        const asistencia = await Asistencia.findByPk(asistenciaId, { transaction, lock: transaction.LOCK.UPDATE });
        if (!asistencia) throw noEncontrada();
        // La confirmaron entre la lectura de arriba y el bloqueo: ahora sí hace falta la firma
        if (asistencia.aprobado && !supervisor) throw faltaFirma();
        await asistencia.update({ anulada_por: supervisor?.id ?? sesion.id }, { transaction });
        await asistencia.destroy({ transaction });
    });
}

// Quitar o restaurar el descuento de un atraso, una falta o un permiso (RF-44). Idempotente: repetirlo no
// cambia quién lo quitó primero.
async function cambiarDescuento(id, quitado, sesion) {
    const asistenciaId = idValido(id);
    if (typeof quitado !== 'boolean') throw errorConEstado(400, '"quitado" tiene que ser true o false.');
    return sequelize.transaction(async (transaction) => {
        const asistencia = await Asistencia.findByPk(asistenciaId, { transaction, lock: transaction.LOCK.UPDATE });
        if (!asistencia) throw noEncontrada();
        if (asistencia.descuento_id === null && !DESCUENTO_SIN_LLEGADA[asistencia.estado]) {
            throw errorConEstado(409, 'Esta asistencia no tiene descuento.');
        }
        if (quitado !== Boolean(asistencia.descuento_quitado_en)) {
            await asistencia.update(
                {
                    descuento_quitado_por: quitado ? sesion.id : null,
                    descuento_quitado_en: quitado ? reloj.ahora() : null
                },
                { transaction }
            );
        }
        return { id: asistencia.id, descuento_quitado: quitado };
    });
}

module.exports = { pendientesDesde, resumenDe, confirmarPendientes, anular, cambiarDescuento };
