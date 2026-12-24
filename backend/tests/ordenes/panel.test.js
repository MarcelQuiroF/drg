const { comoRol } = require('../soporte/api');
const { mesaLibre } = require('../soporte/datos');
const {
    Mesa,
    Piso,
    Orden,
    Cliente,
    Reserva,
    Empleado,
    Horario,
    Asistencia,
    DescuentoAtraso
} = require('../../src/models');

let admin;
beforeAll(async () => {
    admin = await comoRol('ADMIN');
});

async function panel(dia) {
    const consulta = admin.get('/reportes/dashboard');
    if (dia) consulta.query({ inicio: dia, fin: dia });
    return (await consulta.expect(200)).body;
}

test('la ocupación actual ignora el rango, las mesas inactivas y los pisos inactivos', async () => {
    const inicial = await Mesa.count({ where: { activo: true }, include: [{ model: Piso, where: { activo: true } }] });
    const piso = await Piso.create({ numero: 99, nombre: 'Piso cerrado', activo: false });
    for (const datos of [{}, {}, { activo: false }, { piso_id: piso.id }]) {
        const mesa = await mesaLibre(datos);
        await Orden.create({ mesa_id: mesa.id });
    }
    const reservada = await mesaLibre();
    const cliente = await Cliente.create({ nombre: 'Reserva panel', telefono: '70000361' });
    await Reserva.create({
        cliente_id: cliente.id,
        mesa_id: reservada.id,
        estado: 'PENDIENTE',
        hora: new Date(Date.now() + 3600000)
    });
    const libre = await mesaLibre();
    await Orden.create({ mesa_id: libre.id, finalizado: true, cobrada_en: new Date() });
    for (const dia of ['2024-02-29', null]) {
        expect((await panel(dia)).mesas).toEqual({ ocupadas: 2, total: inicial + 4 });
    }
});

test('los atrasos usan el día boliviano y conservan los descuentos históricos y quitados', async () => {
    const empleado = await Empleado.create({
        nombre: 'Prueba panel',
        ci: '620361LP',
        rol: 'MESERO',
        contrasenia: 'prueba-panel',
        activo: false
    });
    const empleado_id = empleado.id;
    const horario = await Horario.create({ empleado_id, dia: 'JUEVES', hora_entrada: '23:30:00' });
    const porcentaje = await DescuentoAtraso.findOne({ where: { descuento_porcentual: 10 } });
    const fijo = await DescuentoAtraso.create({ cantidad_tiempo: '00:13:00', descuento_monto: 3.15 });
    const registrar = (fecha, datos) =>
        Asistencia.create({
            empleado_id,
            horario_id: horario.id,
            fecha_hora_llegada: new Date(fecha),
            ...datos
        });
    await registrar('2024-03-01T03:45:00Z', { descuento_id: porcentaje.id });
    await registrar('2024-03-08T03:45:00Z', { descuento_id: fijo.id });
    await registrar('2024-03-15T03:45:00Z', {
        descuento_id: fijo.id,
        descuento_quitado_en: new Date(),
        descuento_quitado_por: empleado_id
    });
    await registrar('2024-03-22T03:30:00Z', {});
    await registrar('2024-03-29T03:30:00Z', { estado: 'FALTA' });
    await registrar('2024-04-05T03:30:00Z', { estado: 'PERMISO' });
    // Un homónimo inactivo debe tener sus propios acumulados.
    const otro = await Empleado.create({
        nombre: empleado.nombre,
        ci: '620362LP',
        rol: 'MESERO',
        contrasenia: 'prueba-panel',
        activo: false
    });
    const turno = await Horario.create({ empleado_id: otro.id, dia: 'JUEVES', hora_entrada: '23:30:00' });
    await registrar('2024-03-08T03:45:00Z', {
        empleado_id: otro.id,
        horario_id: turno.id,
        descuento_id: porcentaje.id,
        aprobado: true
    });
    await fijo.destroy();
    await empleado.destroy();
    const fila = {
        empleado_id,
        nombre: empleado.nombre,
        cantidad: 1,
        porcentaje_acumulado: 10,
        monto_acumulado: 0,
        quitados: 0
    };
    expect((await panel('2024-02-29')).atrasos).toEqual({ cantidad: 1, empleados: [fila] });
    expect((await panel('2024-03-01')).atrasos).toEqual({ cantidad: 0, empleados: [] });
    expect((await panel()).atrasos).toEqual({
        cantidad: 4,
        empleados: [
            { ...fila, cantidad: 3, monto_acumulado: 3.15, quitados: 1 },
            { ...fila, empleado_id: otro.id }
        ]
    });
});
