'use strict';

// #335: al cerrar el día, quien tenía turno y no marcó queda con una FALTA (RF-43, RF-44).
// El día se fija en el pasado: así las horas no dependen de cuándo corre la prueba.
const { Op } = require('sequelize');
const { comoRol, USUARIOS } = require('../soporte/api');
const { Asistencia, DescuentoAtraso, Empleado, Horario, Jornada, sequelize } = require('../../src/models');
const { fechaLocal } = require('../../src/utils/fechas');
const { diaDeLaSemana } = require('../../src/utils/atraso');
const reloj = require('../../src/utils/reloj');

const AYER = fechaLocal(new Date(Date.now() - 24 * 3600 * 1000));
const ayerALas = (hora) => new Date(`${AYER}T${hora}`);

let admin;
let cajero;
beforeAll(async () => {
    admin = await comoRol('ADMIN');
    cajero = await comoRol('CAJERO');
});

beforeEach(async () => {
    await sequelize.query('DELETE FROM asistencia; DELETE FROM jornada_reapertura; DELETE FROM jornada;');
    await Empleado.update({ activo: false }, { where: { ci: { [Op.like]: '33500%' } } });
    const { id } = await Empleado.findOne({ where: { ci: USUARIOS.CAJERO.ci } });
    await Jornada.create({ fecha: AYER, abierta_por: id, abierta_en: ayerALas('09:00:00') });
});
afterEach(() => jest.restoreAllMocks());

let contador = 0;
// Un empleado con turno ayer a las 14:00, que ya estaba en la agenda desde la semana anterior
async function conTurnoAyer({ entrada = '14:00:00', agendadoEn = new Date('2026-01-01T12:00:00Z'), ...datos } = {}) {
    contador += 1;
    const empleado = await Empleado.create({
        nombre: `Con turno ${contador}`,
        ci: `33500${contador}LP`,
        contrasenia: 'drg-prueba-335',
        rol: 'MESERO',
        ...datos
    });
    const horario = await Horario.create({
        dia: diaDeLaSemana(ayerALas('12:00:00')),
        hora_entrada: entrada,
        empleado_id: empleado.id
    });
    await sequelize.query('UPDATE horario SET "createdAt" = :agendadoEn WHERE id = :id', {
        replacements: { agendadoEn, id: horario.id }
    });
    return { empleado, horario };
}

const marcar = ({ empleado, horario }, datos = {}) =>
    Asistencia.create({
        empleado_id: empleado.id,
        horario_id: horario.id,
        fecha_hora_llegada: ayerALas('14:01:00'),
        aprobado: true,
        ...datos
    });

function cerrar(hora = '23:00:00') {
    jest.spyOn(reloj, 'ahora').mockReturnValue(ayerALas(hora));
    return cajero.post('/jornadas/actual/cerrar').send({ ...USUARIOS.CAJERO, monto_contado: 0 });
}
const faltasDe = ({ empleado }, opciones = {}) =>
    Asistencia.findAll({ where: { empleado_id: empleado.id, estado: 'FALTA' }, ...opciones });

test('quien no marcó queda con una falta confirmada que descuenta el día; quien marcó o tuvo permiso, no', async () => {
    const [ausente, presente, conPermiso] = [await conTurnoAyer(), await conTurnoAyer(), await conTurnoAyer()];
    await marcar(presente);
    await marcar(conPermiso, { estado: 'PERMISO' });

    const res = await cerrar();
    expect(res.status).toBe(200);
    expect(res.body.jornada.cerrada_en).not.toBeNull();
    expect(res.body.faltas).toEqual([{ id: ausente.empleado.id, nombre: ausente.empleado.nombre }]);

    const [falta, ...otras] = await faltasDe(ausente);
    expect(otras).toEqual([]);
    const { id } = await DescuentoAtraso.findOne({ where: { motivo: 'FALTA' } });
    expect(falta).toMatchObject({ aprobado: true, aprobada_por: null, descuento_id: id });
    expect(falta.fecha_hora_llegada).toEqual(ayerALas('14:00:00'));
    expect(await faltasDe(presente)).toEqual([]);
    expect(await faltasDe(conPermiso)).toEqual([]);

    const { body } = await admin.get('/reportes/asistencias').query({ mes: AYER.slice(0, 7) });
    const enElReporte = body.empleados.find((e) => e.empleado_id === ausente.empleado.id);
    expect(enElReporte.asistencias).toMatchObject([{ fecha: AYER, estado: 'FALTA', descuento_porcentual: 100 }]);
});

test('no hay falta para un inactivo, sin turno ese día, con el turno por empezar o agendado después de su hora', async () => {
    const sinFalta = [
        await conTurnoAyer({ activo: false }),
        await conTurnoAyer({ entrada: '18:00:00' }),
        await conTurnoAyer({ agendadoEn: ayerALas('15:00:00') })
    ];
    const otroDia = await conTurnoAyer();
    await otroDia.horario.update({ dia: diaDeLaSemana(new Date()) });
    const res = await cerrar('17:00:00');
    expect(res.status).toBe(200);
    expect(res.body.faltas).toEqual([]);
    for (const turno of [...sinFalta, otroDia]) expect(await faltasDe(turno)).toEqual([]);
});

test('cerrar pasada la medianoche pone la falta en el día abierto, no en el siguiente', async () => {
    const ausente = await conTurnoAyer();
    jest.spyOn(reloj, 'ahora').mockReturnValue(new Date(`${fechaLocal()}T00:40:00`));
    await cajero
        .post('/jornadas/actual/cerrar')
        .send({ ...USUARIOS.CAJERO, monto_contado: 0 })
        .expect(200);
    expect((await faltasDe(ausente)).map((f) => fechaLocal(f.fecha_hora_llegada))).toEqual([AYER]);
});

test('reabrir y volver a cerrar no duplica la falta, ni repone una que se anuló', async () => {
    const [ausente, perdonado] = [await conTurnoAyer(), await conTurnoAyer()];
    await cerrar().expect(200);
    const [anulada] = await faltasDe(perdonado);
    await cajero.delete(`/asistencias/${anulada.id}`).send(USUARIOS.CAJERO).expect(200);

    const { id } = await Jornada.findOne();
    await admin
        .post(`/jornadas/${id}/reabrir`)
        .send({ ...USUARIOS.ADMIN, motivo: 'Prueba' })
        .expect(200);
    const res = await cerrar().expect(200);
    expect(res.body.faltas).toEqual([]);
    expect(await faltasDe(ausente)).toHaveLength(1);
    expect(await faltasDe(perdonado)).toEqual([]);
});

test('si marca su llegada mientras se cierra, gana la llegada y el día se cierra igual', async () => {
    const turno = await conTurnoAyer();
    // La llegada ya se insertó pero todavía no terminó: el cierre no la ve al leer y espera al insertar
    const t = await sequelize.transaction();
    await Asistencia.create(
        {
            empleado_id: turno.empleado.id,
            horario_id: turno.horario.id,
            fecha_hora_llegada: ayerALas('14:01:00'),
            aprobado: true
        },
        { transaction: t }
    );
    const cierre = cerrar().then((res) => res);
    await new Promise((listo) => setTimeout(listo, 700));
    await t.commit();
    const res = await cierre;
    expect(res.status).toBe(200);
    expect(res.body.faltas).toEqual([]);
    expect(await faltasDe(turno)).toEqual([]);
});

test('si el cierre no se puede hacer, no quedan faltas', async () => {
    const [ausente, pendiente] = [await conTurnoAyer(), await conTurnoAyer()];
    await marcar(pendiente, { aprobado: false });
    await cerrar().expect(409); // ASISTENCIAS_SIN_CONFIRMAR
    expect(await faltasDe(ausente)).toEqual([]);
});
