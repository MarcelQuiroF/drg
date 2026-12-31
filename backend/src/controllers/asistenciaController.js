const asistenciaService = require('../services/asistenciaService');
const { Asistencia, Empleado, Horario, DescuentoAtraso } = require('../models');
const httpCodes = require('../utils/httpCodes');
const { Op } = require('sequelize');
const { fechaLocal, inicioDelDia, finDelDia } = require('../utils/fechas');
const { origenDe } = require('../utils/dispositivo');
const { segundosDeAtraso } = require('../utils/atraso');

async function registrarAsistencia(req, res, next) {
    try {
        const { asistencia, atraso } = await asistenciaService.registrar(req.body);
        res.status(httpCodes.CREATED.code).json({
            message: 'Asistencia grabada con éxito.',
            data: asistencia,
            // Lo que calculó el servidor, para que el frontend lo muestre sin calcular nada
            atraso
        });
    } catch (error) {
        next(error);
    }
}

async function listarHoy(req, res, next) {
    try {
        // "Hoy" en Bolivia, aunque el servidor esté en UTC (#27)
        const hoy = fechaLocal();
        const hoyInicio = inicioDelDia(hoy);
        const hoyFin = finDelDia(hoy);

        const asistencias = await Asistencia.findAll({
            where: {
                fecha_hora_llegada: {
                    [Op.between]: [hoyInicio, hoyFin]
                }
            },
            include: [
                { model: Empleado, attributes: ['id', 'nombre', 'rol', 'ci'] },
                { model: Horario, attributes: ['hora_entrada'], paranoid: false },
                // El descuento con el que se registró (#29), aunque después se haya cambiado (#335)
                {
                    model: DescuentoAtraso,
                    attributes: ['id', 'cantidad_tiempo', 'descuento_porcentual', 'descuento_monto'],
                    paranoid: false
                }
            ],
            order: [['fecha_hora_llegada', 'DESC']]
        });

        // Los minutos de atraso los calcula el servidor (RN-01), igual que en el reporte del mes
        res.status(httpCodes.OK.code).json(
            asistencias.map((a) => ({
                ...a.toJSON(),
                minutos:
                    a.estado === 'PRESENTE'
                        ? Math.floor(segundosDeAtraso(a.fecha_hora_llegada, a.Horario.hora_entrada) / 60)
                        : 0
            }))
        );
    } catch (error) {
        next(error);
    }
}

async function confirmarAsistencias(req, res, next) {
    try {
        const confirmadas = await asistenciaService.confirmarPendientes(req.body, origenDe(req));
        res.status(httpCodes.OK.code).json({
            message: confirmadas.length ? 'Llegadas confirmadas.' : 'No había llegadas sin confirmar.',
            confirmadas
        });
    } catch (error) {
        next(error);
    }
}

async function cambiarDescuento(req, res, next) {
    try {
        res.json(await asistenciaService.cambiarDescuento(req.params.id, req.body?.quitado, req.empleado));
    } catch (error) {
        next(error);
    }
}

async function eliminarAsistencia(req, res, next) {
    try {
        await asistenciaService.anular(req.params.id, req.body, req.empleado, origenDe(req));
        res.status(httpCodes.OK.code).json({ message: 'Asistencia anulada, empleado regresado a turnos.' });
    } catch (error) {
        next(error);
    }
}

module.exports = {
    registrarAsistencia,
    listarHoy,
    confirmarAsistencias,
    cambiarDescuento,
    eliminarAsistencia
};
