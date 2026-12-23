const { Op } = require('sequelize');
const { Empleado, Asistencia, Horario, DescuentoAtraso } = require('../models');
const { inicioDelDia, fechaLocal } = require('../utils/fechas');
const { segundosDeAtraso, esDelDia } = require('../utils/atraso');

function detalle(registro) {
    const { id, fecha_hora_llegada: llegada, estado, aprobado, descuento_quitado_en } = registro;
    const { Horario, DescuentoAtraso } = registro;
    const presente = estado === 'PRESENTE';
    const porcentaje = DescuentoAtraso?.descuento_porcentual ?? 0;
    const monto = Number(DescuentoAtraso?.descuento_monto ?? 0);
    const quitado = Boolean(DescuentoAtraso && descuento_quitado_en);
    return {
        id,
        fecha: fechaLocal(llegada),
        estado,
        aprobado,
        minutos: presente ? Math.floor(segundosDeAtraso(llegada, Horario.hora_entrada) / 60) : 0,
        // Lo que se aplica, en % del pago del día o en Bs (#335); 0 si el administrador lo quitó (RF-44)
        descuento_porcentual: quitado ? 0 : porcentaje,
        descuento_monto: quitado ? 0 : monto,
        descuento_original: porcentaje,
        monto_original: monto,
        descuento_quitado: quitado
    };
}

async function reporteMensual(mes) {
    if (typeof mes !== 'string' || !/^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(mes)) {
        const error = new Error('Indique el mes en formato AAAA-MM.');
        error.status = 400;
        throw error;
    }
    const inicio = inicioDelDia(mes + '-01');
    const fin = new Date(inicio);
    fin.setMonth(fin.getMonth() + 1);
    const dias = [];
    for (const dia = new Date(inicio); dia < fin; dia.setDate(dia.getDate() + 1)) {
        dias.push(new Date(dia));
    }

    const registros = await Asistencia.findAll({
        attributes: ['id', 'empleado_id', 'fecha_hora_llegada', 'estado', 'aprobado', 'descuento_quitado_en'],
        where: { fecha_hora_llegada: { [Op.gte]: inicio, [Op.lt]: fin } },
        include: [
            { model: Horario, attributes: ['hora_entrada'], paranoid: false },
            { model: DescuentoAtraso, attributes: ['descuento_porcentual', 'descuento_monto'], paranoid: false }
        ],
        order: [['fecha_hora_llegada', 'ASC']]
    });
    const porEmpleado = Map.groupBy(registros, (registro) => registro.empleado_id);
    const personal = await Empleado.findAll({
        attributes: ['id', 'nombre'],
        paranoid: false,
        where: { [Op.or]: [{ activo: true, deletedAt: null }, { id: [...porEmpleado.keys()] }] },
        include: [{ model: Horario, attributes: ['dia'] }],
        order: [
            ['nombre', 'ASC'],
            ['id', 'ASC']
        ]
    });
    const empleados = personal.map(({ id, nombre, Horarios }) => {
        const asistencias = (porEmpleado.get(id) ?? []).map(detalle);
        const atrasos = asistencias.filter((a) => a.estado === 'PRESENTE');
        return {
            empleado_id: id,
            nombre,
            dias_de_trabajo_del_mes: dias.filter((dia) => Horarios.some((h) => esDelDia(h, dia))).length,
            // Solo los atrasos (RF-45): las faltas y los permisos se ven uno por uno
            porcentaje_acumulado: atrasos.reduce((total, a) => total + a.descuento_porcentual, 0),
            // En centavos, para no arrastrar decimales
            monto_acumulado: atrasos.reduce((total, a) => total + Math.round(a.descuento_monto * 100), 0) / 100,
            sin_confirmar: asistencias.filter((a) => !a.aprobado).length,
            asistencias
        };
    });
    return { mes, empleados };
}

module.exports = { reporteMensual };
