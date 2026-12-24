const { Op } = require('sequelize');
const { Empleado, Asistencia, Horario, DescuentoAtraso } = require('../models');
const { inicioDelDia, fechaLocal } = require('../utils/fechas');
const { segundosDeAtraso, esDelDia } = require('../utils/atraso');

function descuentoAplicado({ DescuentoAtraso, descuento_quitado_en }) {
    const porcentaje = DescuentoAtraso?.descuento_porcentual ?? 0;
    const monto = Number(DescuentoAtraso?.descuento_monto ?? 0);
    const quitado = Boolean(DescuentoAtraso && descuento_quitado_en);
    return {
        // Lo que se aplica, en % del pago del día o en Bs (#335); 0 si el administrador lo quitó (RF-44)
        descuento_porcentual: quitado ? 0 : porcentaje,
        descuento_monto: quitado ? 0 : monto,
        descuento_original: porcentaje,
        monto_original: monto,
        descuento_quitado: quitado
    };
}

function detalle(registro) {
    const { id, fecha_hora_llegada: llegada, estado, aprobado, Horario } = registro;
    return {
        id,
        fecha: fechaLocal(llegada),
        estado,
        aprobado,
        minutos: estado === 'PRESENTE' ? Math.floor(segundosDeAtraso(llegada, Horario.hora_entrada) / 60) : 0,
        ...descuentoAplicado(registro)
    };
}

function acumularDescuentos(atrasos) {
    return {
        porcentaje_acumulado: atrasos.reduce((total, a) => total + a.descuento_porcentual, 0),
        // En centavos, para no arrastrar decimales
        monto_acumulado: atrasos.reduce((total, a) => total + Math.round(a.descuento_monto * 100), 0) / 100
    };
}

async function atrasosDelRango(rango) {
    const registros = await Asistencia.findAll({
        attributes: ['empleado_id', 'descuento_quitado_en'],
        where: {
            estado: 'PRESENTE',
            ...(rango && { fecha_hora_llegada: { [Op.between]: [rango.fechaInicio, rango.fechaFin] } })
        },
        include: [
            { model: Empleado, attributes: ['nombre'], paranoid: false },
            {
                model: DescuentoAtraso,
                attributes: ['descuento_porcentual', 'descuento_monto'],
                paranoid: false,
                where: { motivo: 'ATRASO' }
            }
        ],
        order: [
            [Empleado, 'nombre', 'ASC'],
            ['empleado_id', 'ASC']
        ]
    });
    const empleados = [];
    for (const [empleado_id, grupo] of Map.groupBy(registros, (a) => a.empleado_id)) {
        const descuentos = grupo.map(descuentoAplicado);
        empleados.push({
            empleado_id,
            nombre: grupo[0].Empleado.nombre,
            cantidad: grupo.length,
            ...acumularDescuentos(descuentos),
            quitados: descuentos.filter((a) => a.descuento_quitado).length
        });
    }
    return { cantidad: registros.length, empleados };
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
            ...acumularDescuentos(atrasos),
            sin_confirmar: asistencias.filter((a) => !a.aprobado).length,
            asistencias
        };
    });
    return { mes, empleados };
}

module.exports = { reporteMensual, atrasosDelRango };
