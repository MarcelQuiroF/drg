'use strict';

// Registrar, confirmar y anular llegadas, registrar las faltas al cerrar el día y quitar descuentos (RF-43,
// RF-44, RN-09, RN-10, #30, #331, #335).
const { Op } = require('sequelize');
const { Asistencia, Empleado, Horario, Jornada, sequelize } = require('../models');
const { buscarHorarioVigente } = require('./empleadoService');
const { vigentes } = require('./descuentosAsistenciaService');
const { empleadoTienePermiso } = require('../config/permisos');
const { verificarCredenciales } = require('../utils/credenciales');
const { registrarAcceso } = require('../utils/registroDeAccesos');
const { errorConEstado } = require('../utils/orderUtils');
const { fechaLocal, inicioDelDia, finDelDia } = require('../utils/fechas');
const { esDelDia, segundosDeAtraso, descuentoDelRegistro } = require('../utils/atraso');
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

function idValido(id, deQuien = 'de la asistencia') {
    const numero = Number(id);
    if (!Number.isSafeInteger(numero) || numero <= 0) throw errorConEstado(400, `El id ${deQuien} no es válido.`);
    return numero;
}

const noEncontrada = () => errorConEstado(404, 'Asistencia no encontrada.');

// Registrar con un toque (RF-43, #335): la sesión presta la pantalla y nadie escribe su contraseña. El control
// es la confirmación: la llegada (o el permiso) queda pendiente hasta que firma alguien que autoriza. La hora,
// el atraso y el descuento los pone el servidor (RN-01, #29); lo que mande el navegador se ignora.
async function registrar({ empleado_id, horario_id, estado } = {}) {
    if (!empleado_id || !estado) {
        throw errorConEstado(400, 'Faltan parámetros obligatorios (empleado_id, estado).');
    }
    if (!['PRESENTE', 'PERMISO'].includes(estado)) {
        throw errorConEstado(400, 'Se registra PRESENTE o PERMISO. Las faltas se registran solas al cerrar el día.');
    }
    const empleadoId = idValido(empleado_id, 'del empleado');
    // Sin la hora de entrada no se puede calcular el atraso (decisión de Marcelo, #28)
    if (!horario_id) {
        throw errorConEstado(400, 'El empleado no tiene un horario para hoy: no se puede registrar la llegada.');
    }
    const horario = await buscarHorarioVigente(empleadoId, idValido(horario_id, 'del horario'));
    if (!horario) throw errorConEstado(400, 'El horario indicado no existe o no es de ese empleado.');
    const empleado = await Empleado.findByPk(empleadoId, { attributes: ['activo'] });
    if (!empleado?.activo) throw errorConEstado(400, 'El empleado está inactivo.');

    const llegada = reloj.ahora();
    if (!esDelDia(horario, llegada)) {
        throw errorConEstado(400, `El horario indicado es del ${horario.dia}, no de hoy.`);
    }
    const segundos = estado === 'PRESENTE' ? segundosDeAtraso(llegada, horario.hora_entrada) : 0;
    const descuento = descuentoDelRegistro(estado, segundos, await vigentes());
    const asistencia = await Asistencia.create({
        empleado_id: empleadoId,
        horario_id: horario.id,
        estado,
        fecha_hora_llegada: llegada,
        descuento_id: descuento?.id ?? null,
        aprobado: false
    });
    return {
        asistencia,
        atraso: {
            minutos: Math.floor(segundos / 60),
            segundos,
            descuento_porcentual: descuento?.descuento_porcentual ?? 0,
            descuento_monto: Number(descuento?.descuento_monto ?? 0)
        }
    };
}

// Al cerrar el día `fecha`: una FALTA por cada empleado activo que tenía que haber entrado y no marcó (RF-43,
// #335, ⚠ valor de prueba: el momento y a quiénes). Corre en la transacción del cierre: o cierra con sus faltas
// o no pasa nada. Quedan confirmadas, sin `aprobada_por`: las puso el sistema. Devuelve a quiénes.
//
// No hay falta si el turno todavía no empezó, ni si se agregó a la agenda después de su hora de entrada. Una
// falta que alguien anuló tampoco se repone al reabrir y volver a cerrar.
async function registrarFaltas(fecha, cierre, transaction) {
    const delDia = { fecha_hora_llegada: { [Op.between]: [inicioDelDia(fecha), finDelDia(fecha)] } };
    const entradaDe = (horario) => new Date(`${fecha}T${horario.hora_entrada}`);
    const activos = await Empleado.findAll({
        where: { activo: true },
        attributes: ['id', 'nombre'],
        include: [{ model: Horario, required: true }],
        order: [['id', 'ASC']],
        transaction
    });
    const registrados = await Asistencia.findAll({
        where: { ...delDia, [Op.or]: [{ deletedAt: null }, { estado: 'FALTA' }] },
        attributes: ['empleado_id'],
        paranoid: false,
        transaction
    });
    const conRegistro = new Set(registrados.map((a) => a.empleado_id));
    const ausentes = activos
        .filter((empleado) => !conRegistro.has(empleado.id))
        .map((empleado) => ({
            empleado,
            horario: empleado.Horarios.find((h) => esDelDia(h, inicioDelDia(fecha)))
        }))
        .filter(({ horario }) => horario && entradaDe(horario) <= cierre && horario.createdAt < entradaDe(horario));
    if (ausentes.length === 0) return [];

    const descuento = descuentoDelRegistro('FALTA', 0, await vigentes({ transaction }));
    // ON CONFLICT DO NOTHING: si alguien marca su llegada justo ahora, gana la llegada y el cierre sigue
    await Asistencia.bulkCreate(
        ausentes.map(({ empleado, horario }) => ({
            empleado_id: empleado.id,
            horario_id: horario.id,
            estado: 'FALTA',
            fecha_hora_llegada: entradaDe(horario),
            descuento_id: descuento?.id ?? null,
            aprobado: true,
            aprobada_en: cierre
        })),
        { ignoreDuplicates: true, transaction }
    );
    const faltas = await Asistencia.findAll({
        where: { ...delDia, estado: 'FALTA', empleado_id: ausentes.map(({ empleado }) => empleado.id) },
        attributes: ['empleado_id'],
        transaction
    });
    const conFalta = new Set(faltas.map((a) => a.empleado_id));
    return ausentes.map(({ empleado: { id, nombre } }) => ({ id, nombre })).filter(({ id }) => conFalta.has(id));
}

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
        if (asistencia.descuento_id === null) {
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

module.exports = {
    registrar,
    registrarFaltas,
    pendientesDesde,
    resumenDe,
    confirmarPendientes,
    anular,
    cambiarDescuento
};
