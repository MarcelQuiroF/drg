'use strict';

// #335: el administrador configura los tramos de atraso (desde qué minuto, % o monto fijo) y el descuento de
// una falta y de un permiso (RN-01, RF-44).
const { comoRol } = require('../soporte/api');
const { Asistencia, DescuentoAtraso, Empleado, Horario, sequelize } = require('../../src/models');
const { fechaLocal } = require('../../src/utils/fechas');
const { diaDeLaSemana } = require('../../src/utils/atraso');
const { repetirCarrera } = require('../soporte/carreras');
const reloj = require('../../src/utils/reloj');

const RUTA = '/configuracion/asistencias';
const porcentaje = (valor) => ({ tipo: 'PORCENTAJE', valor });
const monto = (valor) => ({ tipo: 'MONTO', valor });
const DE_SIEMPRE = {
    falta: porcentaje(100),
    permiso: porcentaje(0),
    atrasos: [
        { condicion: 'DESDE', minutos: 10, ...porcentaje(10) },
        { condicion: 'DESDE', minutos: 20, ...porcentaje(20) },
        { condicion: 'MAS_DE', minutos: 25, ...porcentaje(100) }
    ]
};

let admin;
let cajero;
beforeAll(async () => {
    admin = await comoRol('ADMIN');
    cajero = await comoRol('CAJERO');
});
beforeEach(() => admin.put(RUTA).send(DE_SIEMPRE).expect(200));
afterEach(() => jest.restoreAllMocks());

let contador = 0;
async function registrarALas(hora, estado = 'PRESENTE') {
    contador += 1;
    const empleado = await Empleado.create({
        nombre: `Descuento ${contador}`,
        ci: `33600${contador}LP`,
        contrasenia: 'drg-prueba-335',
        rol: 'MESERO'
    });
    const horario = await Horario.create({
        dia: diaDeLaSemana(new Date()),
        hora_entrada: '10:00:00',
        empleado_id: empleado.id
    });
    jest.spyOn(reloj, 'ahora').mockReturnValue(new Date(`${fechaLocal()}T${hora}`));
    const { body } = await cajero
        .post('/asistencias')
        .send({ empleado_id: empleado.id, horario_id: horario.id, estado })
        .expect(201);
    return { empleado, atraso: body.atraso, asistencia: body.data };
}
async function enElReporte(empleado) {
    const { body } = await admin.get('/reportes/asistencias').query({ mes: fechaLocal().slice(0, 7) });
    return body.empleados.find((e) => e.empleado_id === empleado.id);
}

test('sin cambios, son los de RN-01, la falta descuenta el día y el permiso nada', async () => {
    const { body } = await admin.get(RUTA).expect(200);
    expect(body).toMatchObject(DE_SIEMPRE);
});

test('un tramo de monto fijo se aplica desde su minuto, en Bs, y suma en el mes', async () => {
    const atrasos = [{ condicion: 'DESDE', minutos: 5, ...monto(12.5) }];
    const { body } = await admin
        .put(RUTA)
        .send({ ...DE_SIEMPRE, atrasos })
        .expect(200);
    expect(body.atrasos).toEqual(atrasos);
    expect(body.ultimo_cambio.empleado.nombre).toBeTruthy();

    expect((await registrarALas('10:04:59')).atraso).toMatchObject({ descuento_porcentual: 0, descuento_monto: 0 });
    const tarde = await registrarALas('10:05:00');
    expect(tarde.atraso).toMatchObject({ minutos: 5, descuento_porcentual: 0, descuento_monto: 12.5 });
    expect(await enElReporte(tarde.empleado)).toMatchObject({
        porcentaje_acumulado: 0,
        monto_acumulado: 12.5,
        asistencias: [{ descuento_monto: 12.5, monto_original: 12.5, descuento_quitado: false }]
    });

    await admin.put(`/asistencias/${tarde.asistencia.id}/descuento`).send({ quitado: true }).expect(200);
    expect(await enElReporte(tarde.empleado)).toMatchObject({
        monto_acumulado: 0,
        asistencias: [{ descuento_monto: 0, monto_original: 12.5, descuento_quitado: true }]
    });
});

test('un cambio vale para los registros nuevos: los anteriores conservan su descuento', async () => {
    const antes = await registrarALas('10:12:00');
    await admin
        .put(RUTA)
        .send({ ...DE_SIEMPRE, atrasos: [{ condicion: 'DESDE', minutos: 10, ...porcentaje(50) }] })
        .expect(200);
    const despues = await registrarALas('10:12:00');
    expect((await enElReporte(antes.empleado)).asistencias).toMatchObject([{ descuento_porcentual: 10 }]);
    expect((await enElReporte(despues.empleado)).asistencias).toMatchObject([{ descuento_porcentual: 50 }]);
    const hoy = (await cajero.get('/asistencias/hoy')).body.find((a) => a.id === antes.asistencia.id);
    expect(hoy.DescuentoAtraso).toMatchObject({ descuento_porcentual: 10 });
});

test('el permiso también se puede configurar; sin tramos, ningún atraso descuenta', async () => {
    await admin
        .put(RUTA)
        .send({ falta: monto(80), permiso: porcentaje(50), atrasos: [] })
        .expect(200);
    expect((await registrarALas('10:00:00', 'PERMISO')).atraso.descuento_porcentual).toBe(50);
    expect((await registrarALas('13:00:00')).atraso).toMatchObject({ minutos: 180, descuento_porcentual: 0 });
});

test('guardar lo mismo no crea filas, y cambiar uno solo reemplaza ese, con quién lo hizo', async () => {
    const total = await DescuentoAtraso.count({ paranoid: false });
    await admin.put(RUTA).send(DE_SIEMPRE).expect(200);
    expect(await DescuentoAtraso.count({ paranoid: false })).toBe(total);
    await admin
        .put(RUTA)
        .send({ ...DE_SIEMPRE, falta: monto(80) })
        .expect(200);
    expect(await DescuentoAtraso.count({ paranoid: false })).toBe(total + 1);
    const [viejo, nuevo] = await DescuentoAtraso.findAll({
        where: { motivo: 'FALTA' },
        paranoid: false,
        order: [['id', 'DESC']],
        limit: 2
    }).then((filas) => filas.reverse());
    expect(viejo.deletedAt).not.toBeNull();
    expect(viejo.quitado_por).not.toBeNull();
    expect(nuevo).toMatchObject({ descuento_monto: '80.00', creado_por: viejo.quitado_por, deletedAt: null });
});

const tramo = (cambios) => ({ atrasos: [{ condicion: 'DESDE', minutos: 10, ...porcentaje(10), ...cambios }] });
test.each([
    ['sin tramos', { atrasos: undefined }],
    ['sin falta', { falta: undefined }],
    ['un porcentaje de más de 100', { falta: porcentaje(101) }],
    ['un porcentaje con decimales', { falta: porcentaje(10.5) }],
    ['un monto negativo', { permiso: monto(-1) }],
    ['un monto con tres decimales', { permiso: monto(1.005) }],
    ['un valor como texto', { falta: porcentaje('100') }],
    ['un tipo que no existe', { falta: { tipo: 'DIAS', valor: 1 } }],
    ['un tramo desde 0 min', tramo({ minutos: 0 })],
    ['un tramo que no descuenta', tramo({ valor: 0 })],
    ['un tramo de un día entero', tramo({ minutos: 1440 })],
    ['una condición que no existe', tramo({ condicion: 'HASTA' })],
    ['dos tramos iguales', { atrasos: [tramo().atrasos[0], tramo({ valor: 30 }).atrasos[0]] }]
])('%s responde 400 y no cambia nada', async (_caso, cambio) => {
    await admin
        .put(RUTA)
        .send({ ...DE_SIEMPRE, ...cambio })
        .expect(400);
    expect((await admin.get(RUTA)).body).toMatchObject(DE_SIEMPRE);
});

test('solo el ADMIN los ve y los cambia', async () => {
    expect((await cajero.get(RUTA).expect(403)).body.permiso).toBe('configuracion.asistencias');
    await cajero.put(RUTA).send(DE_SIEMPRE).expect(403);
});

test('dos cambios a la vez se guardan uno después del otro', async () => {
    const estados = await repetirCarrera(5, (ronda) =>
        [10, 20].map((base) => admin.put(RUTA).send({ ...DE_SIEMPRE, falta: monto(base + ronda) }))
    );
    expect(estados).toEqual(Array(5).fill([200, 200]));
    expect(await DescuentoAtraso.count({ where: { motivo: 'FALTA' } })).toBe(1);
});

test('la base no acepta un descuento con porcentaje y monto, ni dos faltas vigentes', async () => {
    await expect(
        sequelize.query(`UPDATE descuento_atraso SET descuento_monto = 5 WHERE motivo = 'FALTA'`)
    ).rejects.toThrow(/descuento_atraso_porcentaje_o_monto/);
    await expect(DescuentoAtraso.create({ motivo: 'FALTA', descuento_porcentual: 5 })).rejects.toMatchObject({
        name: 'SequelizeUniqueConstraintError'
    });
    expect(await Asistencia.count()).toBeGreaterThan(0);
});
