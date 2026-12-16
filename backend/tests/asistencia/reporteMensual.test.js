const { comoRol } = require('../soporte/api');
const { Empleado, Horario, Asistencia, DescuentoAtraso } = require('../../src/models');

const ruta = '/reportes/asistencias';
let admin;
beforeAll(async () => {
    admin = await comoRol('ADMIN');
});

test.each(['CAJERO', 'MESERO'])('%s no puede consultar el reporte', async (rol) => {
    const api = await comoRol(rol);
    await api.get(ruta).query({ mes: '2024-02' }).expect(403);
});

test.each(['', '2024-00', '2024-13', '2024-2', 'otro'])('rechaza un mes ausente o inválido (%s)', async (mes) => {
    await admin
        .get(ruta)
        .query(mes ? { mes } : {})
        .expect(400);
});

test('ADMIN ve solo registros vigentes del mes boliviano, incluso de empleados inactivos', async () => {
    const empleado = await Empleado.create({
        nombre: 'Prueba mensual',
        ci: '620001LP',
        rol: 'MESERO',
        contrasenia: 'prueba-mensual',
        activo: false
    });
    const horario = await Horario.create({ empleado_id: empleado.id, dia: 'JUEVES', hora_entrada: '23:30:00' });
    const descuento = await DescuentoAtraso.findOne({ where: { descuento_porcentual: 10 } });
    const registrar = (fecha) =>
        Asistencia.create({
            empleado_id: empleado.id,
            horario_id: horario.id,
            fecha_hora_llegada: new Date(fecha),
            aprobado: true,
            descuento_id: descuento.id
        });
    await registrar('2024-02-02T03:40:00Z');
    await registrar('2024-03-01T03:45:00Z');
    await registrar('2024-03-08T03:40:00Z');
    const anulada = await registrar('2024-02-09T03:40:00Z');
    await anulada.destroy();

    const consultar = async (mes) => {
        const { body } = await admin.get(ruta).query({ mes }).expect(200);
        return body.empleados.find((e) => e.empleado_id === empleado.id);
    };
    expect(await consultar('2024-02')).toMatchObject({
        dias_de_trabajo_del_mes: 5,
        porcentaje_acumulado: 20,
        asistencias: [
            { fecha: '2024-02-01', minutos: 10, descuento_porcentual: 10, aprobado: true, estado: 'PRESENTE' },
            { fecha: '2024-02-29', minutos: 15, descuento_porcentual: 10 }
        ]
    });
    expect(await consultar('2024-03')).toMatchObject({ porcentaje_acumulado: 10 });
    expect(await consultar('2024-01')).toBeUndefined();
});
