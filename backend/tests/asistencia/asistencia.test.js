'use strict';

// Asistencia del personal: registro de llegada, aprobación con firma, anulación, horarios y
// descuento por atraso. Casos A1–A6 y T11 del análisis.
const { comoRol, USUARIOS } = require('../soporte/api');
const { Asistencia, Empleado, Horario, DescuentoAtraso } = require('../../src/models');
const { fechaLocal } = require('../../src/utils/fechas');
const { repetirCarrera } = require('../soporte/carreras');

const DIAS_SEMANA = ['DOMINGO', 'LUNES', 'MARTES', 'MIERCOLES', 'JUEVES', 'VIERNES', 'SABADO'];
const CONTRASENIA = 'drg-desarrollo';

let cajero;
let admin;

beforeAll(async () => {
    cajero = await comoRol('CAJERO');
    admin = await comoRol('ADMIN');
});

const empleado = (rol) => Empleado.findOne({ where: { ci: USUARIOS[rol].ci }, rejectOnEmpty: true });

// Un empleado nuevo, con un horario para hoy que empieza a la hora actual (llega puntual).
// Crearlo por prueba evita que una llegada registrada en otra prueba choque con #30.
let contadorEmpleados = 0;
async function empleadoConHorarioHoy() {
    contadorEmpleados += 1;
    const nuevo = await Empleado.create({
        nombre: `Empleado de prueba ${contadorEmpleados}`,
        ci: `90000${contadorEmpleados}LP`,
        contrasenia: 'no-se-usa',
        rol: 'MESERO'
    });
    const ahora = new Date();
    const horario = await Horario.create({
        dia: DIAS_SEMANA[ahora.getDay()],
        hora_entrada: ahora.toTimeString().slice(0, 8),
        hora_salida: '23:59:00',
        empleado_id: nuevo.id
    });
    return { empleado: nuevo, horario };
}

// La llegada la registra el propio empleado con su CI y contraseña (RF-43, #30). Los empleados
// de prueba se crean con 'no-se-usa'; los del seed, con la contraseña de desarrollo.
async function credencialesDe(empleadoId) {
    const e = await Empleado.findByPk(empleadoId, { rejectOnEmpty: true });
    const delSeed = Object.values(USUARIOS).find((u) => u.ci === e.ci);
    return { ci: e.ci, contrasenia: delSeed ? delSeed.contrasenia : 'no-se-usa' };
}

async function registrarLlegada(datos) {
    const credenciales = datos.empleado_id ? await credencialesDe(datos.empleado_id) : {};
    return cajero.post('/asistencias').send({ estado: 'PRESENTE', ...credenciales, ...datos });
}

async function asistenciaNueva() {
    const { empleado: e, horario } = await empleadoConHorarioHoy();
    const res = await registrarLlegada({ empleado_id: e.id, horario_id: horario.id });
    expect(res.status).toBe(201);
    return res.body.data;
}

describe('Registrar la llegada', () => {
    test('con empleado y horario se registra sin aprobar y aparece en las asistencias de hoy', async () => {
        const asistencia = await asistenciaNueva();
        expect(asistencia.aprobado).toBe(false);
        const hoy = (await cajero.get('/asistencias/hoy')).body;
        expect(hoy.map((a) => a.id)).toContain(asistencia.id);
    });

    test('sin empleado_id o sin estado responde 400', async () => {
        expect((await cajero.post('/asistencias').send({ estado: 'PRESENTE' })).status).toBe(400);
        const { empleado: e } = await empleadoConHorarioHoy();
        expect((await registrarLlegada({ empleado_id: e.id, estado: '' })).status).toBe(400);
    });

    test('A1 · registrar dos veces la llegada del mismo empleado el mismo día responde 409 (#30)', async () => {
        const { empleado: e, horario } = await empleadoConHorarioHoy();
        expect((await registrarLlegada({ empleado_id: e.id, horario_id: horario.id })).status).toBe(201);
        const res = await registrarLlegada({ empleado_id: e.id, horario_id: horario.id });
        expect(res.status).toBe(409); // antes de #30, 201
    });

    test('T11 · un empleado sin horario ese día recibe 400 con un mensaje claro (#28)', async () => {
        const sinHorario = await empleado('ADMIN'); // el seed no le asigna horario
        const res = await registrarLlegada({ empleado_id: sinHorario.id });
        expect(res.status).toBe(400); // antes 500: horario_id es NOT NULL en la base
        expect(res.body.message).toMatch(/horario/i);
    });

    test('A6 · el servidor ignora el descuento por atraso que manda el navegador (#29)', async () => {
        const { empleado: e, horario } = await empleadoConHorarioHoy(); // llega a la hora de entrada
        const descuento = await DescuentoAtraso.findOne({ where: { descuento_porcentual: 100 }, rejectOnEmpty: true });
        const res = await registrarLlegada({ empleado_id: e.id, horario_id: horario.id, descuento_id: descuento.id });
        expect(res.status).toBe(201);
        // RN-01: con menos de 10 min de atraso no hay descuento. Antes de #29 guardaba el −100 % enviado.
        expect(res.body.data.descuento_id).toBeNull();
    });
});

describe('Aprobar la llegada (doble verificación)', () => {
    const aprobar = (id, ci, contrasenia) => cajero.put(`/asistencias/${id}/aprobar`).send({ ci, contrasenia });

    // 403 y no 401: quien aprueba tiene sesión; lo que no sirve es la firma del supervisor (#26)
    test('A2 · con contraseña incorrecta responde 403 y no se aprueba', async () => {
        const asistencia = await asistenciaNueva();
        expect((await aprobar(asistencia.id, USUARIOS.CAJERO.ci, 'incorrecta')).status).toBe(403);
        await expect(Asistencia.findByPk(asistencia.id)).resolves.toMatchObject({ aprobado: false });
    });

    test('A2 · con la firma de un MESERO responde 403 y no se aprueba', async () => {
        const asistencia = await asistenciaNueva();
        expect((await aprobar(asistencia.id, USUARIOS.MESERO.ci, CONTRASENIA)).status).toBe(403);
        await expect(Asistencia.findByPk(asistencia.id)).resolves.toMatchObject({ aprobado: false });
    });

    test('sin CI o sin contraseña responde 400', async () => {
        const asistencia = await asistenciaNueva();
        expect((await aprobar(asistencia.id, USUARIOS.CAJERO.ci, '')).status).toBe(400);
    });

    test.each(['ADMIN', 'CAJERO'])('A3 · con la firma del %s responde 200 y queda aprobada', async (rol) => {
        const asistencia = await asistenciaNueva();
        expect((await aprobar(asistencia.id, USUARIOS[rol].ci, CONTRASENIA)).status).toBe(200);
        await expect(Asistencia.findByPk(asistencia.id)).resolves.toMatchObject({ aprobado: true });
    });
});

describe('Anular una asistencia', () => {
    test('una asistencia sin aprobar se puede quitar para devolver al empleado a la lista', async () => {
        const asistencia = await asistenciaNueva();
        expect((await cajero.delete(`/asistencias/${asistencia.id}`)).status).toBe(200);
        expect(await Asistencia.findByPk(asistencia.id)).toBeNull();
        // RN-09: queda anulada, no borrada (#30)
        expect(await Asistencia.findByPk(asistencia.id, { paranoid: false })).not.toBeNull();
    });

    test('A4 · una asistencia aprobada no se puede borrar sin firma (#30)', async () => {
        const asistencia = await asistenciaNueva();
        await cajero
            .put(`/asistencias/${asistencia.id}/aprobar`)
            .send({ ci: USUARIOS.CAJERO.ci, contrasenia: CONTRASENIA });
        const res = await cajero.delete(`/asistencias/${asistencia.id}`);
        expect(res.status).toBeGreaterThanOrEqual(400); // antes de #30, 200
        // RN-09: se anula sin borrar; antes desaparecía por el borrado físico
        expect(await Asistencia.findByPk(asistencia.id, { paranoid: false })).not.toBeNull();
    });
});

describe('Horarios del empleado', () => {
    async function guardarHorarios(e, horarios) {
        const res = await admin.put(`/empleados/${e.id}`).send({ horarios });
        expect(res.status).toBe(200);
    }

    test.each([
        ['24:00', '13:00'],
        ['05:00', '13:60'],
        ['05:00', '05:00:00'],
        ['05:00', '04:59'],
        ['05:00', null]
    ])('rechaza %s a %s sin cambiar la agenda (#61)', async (hora_entrada, hora_salida) => {
        const { empleado: e, horario } = await empleadoConHorarioHoy();
        const res = await admin
            .put(`/empleados/${e.id}`)
            .send({ horarios: [{ dia: horario.dia, hora_entrada, hora_salida }] });
        expect(res.status).toBe(400);
        expect((await Horario.findByPk(horario.id)).hora_entrada).toBe(horario.hora_entrada);
    });

    test('al crear un empleado guarda las dos horas del formulario (#61)', async () => {
        const res = await admin.post('/empleados').send({
            nombre: 'Prueba horario',
            ci: '910001LP',
            contrasenia: 'no-se-usa',
            rol: 'MESERO',
            horarios: [{ dia: 'LUNES', hora_entrada: '05:00', hora_salida: '13:00' }]
        });
        expect(res.status).toBe(201);
        const agenda = (await admin.get('/empleados')).body.find((emp) => emp.id === res.body.data.id).Horarios;
        expect(agenda).toMatchObject([{ dia: 'LUNES', hora_entrada: '05:00:00', hora_salida: '13:00:00' }]);
    });

    test('A5 · guardar un horario con hora de salida conserva entrada y salida (#61)', async () => {
        const { empleado: e } = await empleadoConHorarioHoy();
        await guardarHorarios(e, [{ dia: 'LUNES', hora_entrada: '05:00:00', hora_salida: '13:00:00' }]);
        const guardado = await Horario.findOne({ where: { empleado_id: e.id, dia: 'LUNES' }, rejectOnEmpty: true });
        expect(guardado.hora_entrada).toBe('05:00:00');
        expect(guardado.hora_salida).toBe('13:00:00');
    });

    // Un horario vigente por día (#275): de un empleado, por día
    const vigentesPorDia = async (e) =>
        (
            await Horario.findAll({
                where: { empleado_id: e.id },
                attributes: ['dia', [Horario.sequelize.fn('count', '*'), 'n']],
                group: ['dia'],
                raw: true
            })
        ).map(({ dia, n }) => [dia, Number(n)]);

    test('cambiar la hora de un día con asistencias borra (lógico) el horario viejo y las asistencias conservan su hora (#61, #275)', async () => {
        const { empleado: e, horario } = await empleadoConHorarioHoy();
        expect((await registrarLlegada({ empleado_id: e.id, horario_id: horario.id })).status).toBe(201);
        await guardarHorarios(e, [{ dia: horario.dia, hora_entrada: '00:00:00', hora_salida: '00:30:00' }]);

        // Antes de #275 seguía vigente (la versión vieja solo se borraba si no tenía asistencias)
        expect(await Horario.findByPk(horario.id)).toBeNull();
        expect(await Horario.findByPk(horario.id, { paranoid: false })).not.toBeNull();
        expect(await vigentesPorDia(e)).toEqual([[horario.dia, 1]]);
        const agenda = (await admin.get('/empleados')).body.find((emp) => emp.id === e.id).Horarios;
        expect(agenda).toMatchObject([{ dia: horario.dia, hora_entrada: '00:00:00', hora_salida: '00:30:00' }]);
        expect((await registrarLlegada({ empleado_id: e.id, horario_id: horario.id })).status).toBe(400);

        await guardarHorarios(e, []);
        expect(await vigentesPorDia(e)).toEqual([]);
        const hoy = (await cajero.get('/asistencias/hoy')).body;
        expect(hoy.find((a) => a.horario_id === horario.id).Horario.hora_entrada).toBe(horario.hora_entrada);
        // El reporte mensual mide el atraso contra la entrada original (llegó puntual), no contra las 00:00
        const { body } = await admin
            .get('/reportes/asistencias')
            .query({ mes: fechaLocal().slice(0, 7) })
            .expect(200);
        expect(body.empleados.find((emp) => emp.empleado_id === e.id).asistencias).toMatchObject([{ minutos: 0 }]);
    });

    test('un día que no cambia conserva su horario; el que se quita se borra de forma lógica (#275)', async () => {
        const { empleado: e, horario } = await empleadoConHorarioHoy();
        const hoy = { dia: horario.dia, hora_entrada: horario.hora_entrada, hora_salida: horario.hora_salida };
        const otroDia = DIAS_SEMANA.find((d) => d !== horario.dia);
        await guardarHorarios(e, [hoy, { dia: otroDia, hora_entrada: '09:00', hora_salida: '17:00' }]);
        expect(await Horario.findByPk(horario.id)).not.toBeNull();
        const delOtroDia = await Horario.findOne({ where: { empleado_id: e.id, dia: otroDia }, rejectOnEmpty: true });

        await guardarHorarios(e, [hoy]);
        expect(await Horario.findByPk(horario.id)).not.toBeNull();
        expect(await Horario.findByPk(delOtroDia.id)).toBeNull();
        expect(await Horario.findByPk(delOtroDia.id, { paranoid: false })).not.toBeNull();
    });

    test('dos ediciones a la vez de la misma agenda no dejan dos horarios vigentes para un día (#275)', async () => {
        const { empleado: e, horario } = await empleadoConHorarioHoy();
        // Con una asistencia, antes de #275 el horario de hoy nunca se borraba
        expect((await registrarLlegada({ empleado_id: e.id, horario_id: horario.id })).status).toBe(201);
        const otroDia = DIAS_SEMANA.find((d) => d !== horario.dia);
        const estados = await repetirCarrera(8, (ronda) =>
            ['08', '10'].map((hora) =>
                admin.put(`/empleados/${e.id}`).send({
                    horarios: [
                        { dia: horario.dia, hora_entrada: `${hora}:0${ronda}`, hora_salida: '20:00' },
                        { dia: otroDia, hora_entrada: `${hora}:00`, hora_salida: '20:00' }
                    ]
                })
            )
        );
        // Las dos ediciones se guardan (una después de la otra) y no chocan con el índice
        expect(estados).toEqual(Array(8).fill([200, 200]));
        expect((await vigentesPorDia(e)).sort()).toEqual(
            [
                [horario.dia, 1],
                [otroDia, 1]
            ].sort()
        );
    });
});
