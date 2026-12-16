const { Op } = require('sequelize');
const { Empleado, Asistencia, Horario, DescuentoAtraso } = require('../models');
const { inicioDelDia, fechaLocal } = require('../utils/fechas');
const { segundosDeAtraso, esDelDia } = require('../utils/atraso');

function detalle({ fecha_hora_llegada: llegada, estado, aprobado, Horario, DescuentoAtraso }) {
    const presente = estado === 'PRESENTE';
    return {
        fecha: fechaLocal(llegada),
        estado,
        aprobado,
        minutos: presente ? Math.floor(segundosDeAtraso(llegada, Horario.hora_entrada) / 60) : 0,
        descuento_porcentual: presente ? Number(DescuentoAtraso?.descuento_porcentual ?? 0) : 0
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
        attributes: ['empleado_id', 'fecha_hora_llegada', 'estado', 'aprobado'],
        where: { fecha_hora_llegada: { [Op.gte]: inicio, [Op.lt]: fin } },
        include: [
            { model: Horario, attributes: ['hora_entrada'], paranoid: false },
            { model: DescuentoAtraso, attributes: ['descuento_porcentual'], paranoid: false }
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
        return {
            empleado_id: id,
            nombre,
            dias_de_trabajo_del_mes: dias.filter((dia) => Horarios.some((h) => esDelDia(h, dia))).length,
            porcentaje_acumulado: asistencias.reduce((total, a) => total + a.descuento_porcentual, 0),
            asistencias
        };
    });
    return { mes, empleados };
}

module.exports = { reporteMensual };
