'use strict';

// #331: permiso por empleado, confirmar todas las llegadas, aviso al cerrar y descuentos que se quitan
// (RF-43, RF-44, RN-10, ADR-017).
const { comoRol, conElToken, anonimo, USUARIOS } = require('../soporte/api');
const { abrirDiaDePrueba } = require('../soporte/baseDePruebas');
const { Asistencia, DescuentoAtraso, Empleado, Horario, Jornada, sequelize } = require('../../src/models');
const { fechaLocal } = require('../../src/utils/fechas');
const { diaDeLaSemana } = require('../../src/utils/atraso');
const { empleadoTienePermiso, permisosDelEmpleado, CATALOGO } = require('../../src/config/permisos');

const CONTRASENIA = 'drg-prueba-331';

let admin;
let cajero;
let mesero;
beforeAll(async () => {
    admin = await comoRol('ADMIN');
    cajero = await comoRol('CAJERO');
    mesero = await comoRol('MESERO');
});

beforeEach(async () => {
    await sequelize.query('DELETE FROM asistencia');
    await sequelize.query('DELETE FROM jornada');
    await abrirDiaDePrueba(sequelize);
});

let contador = 0;
async function empleadoNuevo(datos = {}) {
    contador += 1;
    return Empleado.create({
        nombre: `Empleado #331 ${contador}`,
        ci: `33100${contador}LP`,
        contrasenia: CONTRASENIA,
        rol: 'MESERO',
        ...datos
    });
}

async function llegadaDe(empleado, datos = {}) {
    const [horario] = await Horario.findOrCreate({
        where: { empleado_id: empleado.id, dia: diaDeLaSemana(new Date()) },
        defaults: { hora_entrada: '10:00:00' }
    });
    return Asistencia.create({ empleado_id: empleado.id, horario_id: horario.id, estado: 'PRESENTE', ...datos });
}
const llegada = async (datos) => llegadaDe(await empleadoNuevo(), datos);

const firma = (empleado) => ({ ci: empleado.ci, contrasenia: CONTRASENIA });
const confirmar = (api, credenciales) => api.post('/asistencias/confirmar').send(credenciales);

describe('RN-10 · permiso de autorizar por empleado (ADR-017)', () => {
    test.each([
        ['MESERO', null, false],
        ['MESERO', true, true],
        ['COCINA', true, true],
        ['CAJERO', null, true],
        ['CAJERO', false, false],
        ['ADMIN', false, true]
    ])('un %s con la excepción en %p: ¿autoriza? %p', (rol, autoriza_asistencias, esperado) => {
        const empleado = { rol, autoriza_asistencias };
        expect(empleadoTienePermiso(empleado, 'asistencia.aprobar')).toBe(esperado);
        expect(permisosDelEmpleado(empleado).includes('asistencia.aprobar')).toBe(esperado);
    });

    test('la excepción no toca ningún otro permiso ni pasa por encima del alcance de la PWA', () => {
        const sin = permisosDelEmpleado({ rol: 'MESERO', autoriza_asistencias: null });
        const con = permisosDelEmpleado({ rol: 'MESERO', autoriza_asistencias: true });
        expect(con.filter((p) => !sin.includes(p))).toEqual(['asistencia.aprobar']);
        expect(permisosDelEmpleado({ rol: 'MESERO', autoriza_asistencias: true }, 'pedidos')).not.toContain(
            'asistencia.aprobar'
        );
        expect(permisosDelEmpleado({ rol: 'ADMIN', autoriza_asistencias: false })).toEqual(Object.keys(CATALOGO));
    });

    test('el ADMIN lo da y lo quita desde el panel, y vale desde la siguiente petición', async () => {
        const empleado = await empleadoNuevo();
        const login = await anonimo.post('/auth/login').send(firma(empleado)).expect(200);
        const api = conElToken(login.body.token);
        const puede = async () => (await api.get('/empleados/perfil')).body.permisos.includes('asistencia.aprobar');
        const poner = (autoriza_asistencias) =>
            admin.put(`/empleados/${empleado.id}`).send({ autoriza_asistencias }).expect(200);

        expect(await puede()).toBe(false);
        await poner(true);
        expect(await puede()).toBe(true);
        const { id } = await llegada();
        await api.delete(`/asistencias/${id}`).expect(200);

        await poner(null);
        expect(await puede()).toBe(false);
        await api.delete(`/asistencias/${(await llegada()).id}`).expect(403);
        // Editar otro dato no cambia la excepción
        await poner(true);
        await admin.put(`/empleados/${empleado.id}`).send({ nombre: 'Otro nombre' }).expect(200);
        expect(await puede()).toBe(true);
    });

    test('al crear se guarda, un valor que no es booleano ni null responde 400 y solo lo cambia el ADMIN', async () => {
        const datos = { nombre: 'Con permiso', ci: '331900LP', contrasenia: CONTRASENIA, rol: 'MESERO' };
        const res = await admin.post('/empleados').send({ ...datos, autoriza_asistencias: true });
        expect(res.status).toBe(201);
        expect(res.body.data.autoriza_asistencias).toBe(true);
        const ruta = `/empleados/${res.body.data.id}`;
        await admin.put(ruta).send({ autoriza_asistencias: 'si' }).expect(400);
        await cajero.put(ruta).send({ autoriza_asistencias: false }).expect(403);
        expect((await Empleado.findByPk(res.body.data.id)).autoriza_asistencias).toBe(true);
    });
});

describe('RF-43 · confirmar todas las llegadas pendientes', () => {
    test('una firma confirma todas y guarda quién y cuándo; repetirlo no encuentra nada', async () => {
        const pendientes = [await llegada(), await llegada({ estado: 'FALTA' })];
        const res = await confirmar(cajero, USUARIOS.CAJERO).expect(200);
        expect(res.body.confirmadas.map((c) => c.id)).toEqual(pendientes.map((a) => a.id));
        const firmante = await Empleado.findOne({ where: { ci: USUARIOS.CAJERO.ci } });
        for (const { id } of pendientes) {
            const fila = await Asistencia.findByPk(id);
            expect(fila).toMatchObject({ aprobado: true, aprobada_por: firmante.id });
            expect(fila.aprobada_en).toBeInstanceOf(Date);
        }
        // La firma de otro después no reemplaza a quien confirmó
        expect((await confirmar(cajero, USUARIOS.ADMIN).expect(200)).body.confirmadas).toEqual([]);
        expect((await Asistencia.findByPk(pendientes[0].id)).aprobada_por).toBe(firmante.id);
    });

    test('el que firma puede ser de cocina: la sesión solo presta la pantalla', async () => {
        const { id } = await llegada();
        const cocina = await empleadoNuevo({ rol: 'COCINA', autoriza_asistencias: true });
        await confirmar(mesero, firma(cocina)).expect(200);
        expect((await Asistencia.findByPk(id)).aprobada_por).toBe(cocina.id);
    });

    test('A2 · sin firma, 400; contraseña incorrecta, un mesero o un cajero sin el permiso, 403', async () => {
        const { id } = await llegada();
        const sinPermiso = await empleadoNuevo({ rol: 'CAJERO', autoriza_asistencias: false });
        await confirmar(cajero, {}).expect(400);
        await confirmar(cajero, { ci: USUARIOS.CAJERO.ci }).expect(400);
        await confirmar(cajero, { ...USUARIOS.CAJERO, contrasenia: 'incorrecta' }).expect(403);
        await confirmar(cajero, USUARIOS.MESERO).expect(403);
        await confirmar(cajero, firma(sinPermiso)).expect(403);
        expect((await Asistencia.findByPk(id)).aprobado).toBe(false);
    });

    test('no confirma las anuladas ni las de un día ya cerrado', async () => {
        const anulada = await llegada();
        await anulada.destroy();
        const ayer = await llegada({ fecha_hora_llegada: new Date(Date.now() - 24 * 3600 * 1000) });
        expect((await confirmar(cajero, USUARIOS.CAJERO).expect(200)).body.confirmadas).toEqual([]);
        expect((await Asistencia.findByPk(ayer.id)).aprobado).toBe(false);
        expect((await Asistencia.findByPk(anulada.id, { paranoid: false })).aprobado).toBe(false);
    });

    test('si el día abierto es el de ayer (pasada la medianoche), entran también las de ayer', async () => {
        const hace24h = new Date(Date.now() - 24 * 3600 * 1000);
        await Jornada.update({ fecha: fechaLocal(hace24h), abierta_en: hace24h }, { where: { cerrada_en: null } });
        const ayer = await llegada({ fecha_hora_llegada: hace24h });
        const res = await confirmar(cajero, USUARIOS.CAJERO).expect(200);
        expect(res.body.confirmadas.map((c) => c.id)).toEqual([ayer.id]);
    });

    test('si la confirman mientras se anula, la anulación pide la firma', async () => {
        const { id } = await llegada();
        // Otra petición la confirmó y todavía no terminó: la anulación la lee sin confirmar y espera el bloqueo
        const t = await sequelize.transaction();
        await Asistencia.update({ aprobado: true }, { where: { id }, transaction: t });
        const anulacion = cajero.delete(`/asistencias/${id}`).then((res) => res);
        await new Promise((listo) => setTimeout(listo, 300));
        await t.commit();
        expect((await anulacion).status).toBe(400);
        expect(await Asistencia.findByPk(id)).toMatchObject({ aprobado: true, anulada_por: null });
    });
});

describe('RF-43 · aviso al cerrar el día', () => {
    const cerrar = (extra = {}) =>
        cajero.post('/jornadas/actual/cerrar').send({ ...USUARIOS.CAJERO, monto_contado: 0, ...extra });

    test('con llegadas sin confirmar responde 409 con la lista y el día sigue abierto', async () => {
        const { id, empleado_id } = await llegada();
        const res = await cerrar().expect(409);
        expect(res.body.codigo).toBe('ASISTENCIAS_SIN_CONFIRMAR');
        expect(res.body.asistenciasSinConfirmar).toMatchObject([
            { id, estado: 'PRESENTE', empleado: { id: empleado_id } }
        ]);
        expect(await Jornada.count({ where: { cerrada_en: null } })).toBe(1);
    });

    test('aceptando el aviso, cierra y la llegada queda sin confirmar', async () => {
        const { id } = await llegada();
        await cerrar({ cerrar_sin_confirmar: 'true' }).expect(409); // tiene que ser true, no un texto
        await cerrar({ cerrar_sin_confirmar: true }).expect(200);
        expect((await Asistencia.findByPk(id)).aprobado).toBe(false);
    });

    test('confirmadas o anuladas, no avisa', async () => {
        await llegada();
        await confirmar(cajero, USUARIOS.CAJERO).expect(200);
        await (await llegada()).destroy();
        await cerrar().expect(200);
    });

    test('aceptar el aviso no salta la firma', async () => {
        await llegada();
        await cerrar({ cerrar_sin_confirmar: true, contrasenia: 'incorrecta' }).expect(403);
    });
});

describe('RF-44 · quitar un descuento', () => {
    const cambiar = (api, id, quitado) => api.put(`/asistencias/${id}/descuento`).send({ quitado });
    const enElReporte = async ({ id, empleado_id }) => {
        const { body } = await admin.get('/reportes/asistencias').query({ mes: fechaLocal().slice(0, 7) });
        const empleado = body.empleados.find((e) => e.empleado_id === empleado_id);
        return { empleado, asistencia: empleado.asistencias.find((a) => a.id === id) };
    };
    const conAtraso = async () => {
        const { id } = await DescuentoAtraso.findOne({ where: { descuento_porcentual: 20 }, rejectOnEmpty: true });
        return llegada({ descuento_id: id, aprobado: true });
    };

    test('el atraso deja de sumar en el mes, se guarda quién lo quitó y se puede restaurar', async () => {
        const atraso = await conAtraso();
        expect((await enElReporte(atraso)).empleado.porcentaje_acumulado).toBe(20);

        await cambiar(admin, atraso.id, true).expect(200, { id: atraso.id, descuento_quitado: true });
        const quitado = await enElReporte(atraso);
        expect(quitado.empleado.porcentaje_acumulado).toBe(0);
        expect(quitado.asistencia).toMatchObject({
            descuento_porcentual: 0,
            descuento_original: 20,
            descuento_quitado: true
        });
        const dueno = await Empleado.findOne({ where: { ci: USUARIOS.ADMIN.ci } });
        const { descuento_quitado_por, descuento_quitado_en } = await Asistencia.findByPk(atraso.id);
        expect(descuento_quitado_por).toBe(dueno.id);

        // Repetirlo no cambia cuándo se quitó
        await cambiar(admin, atraso.id, true).expect(200);
        expect((await Asistencia.findByPk(atraso.id)).descuento_quitado_en).toEqual(descuento_quitado_en);

        await cambiar(admin, atraso.id, false).expect(200);
        expect((await enElReporte(atraso)).empleado.porcentaje_acumulado).toBe(20);
        expect(await Asistencia.findByPk(atraso.id)).toMatchObject({
            descuento_quitado_por: null,
            descuento_quitado_en: null
        });
    });

    test('una falta descuenta el día y se quita; un permiso no tiene descuento que quitar (#335)', async () => {
        const { id } = await DescuentoAtraso.findOne({ where: { motivo: 'FALTA' }, rejectOnEmpty: true });
        const falta = await llegada({ estado: 'FALTA', aprobado: true, descuento_id: id });
        const antes = await enElReporte(falta);
        expect(antes.asistencia).toMatchObject({ descuento_porcentual: 100, minutos: 0 });
        expect(antes.empleado.porcentaje_acumulado).toBe(0); // el acumulado es de atrasos
        await cambiar(admin, falta.id, true).expect(200);
        expect((await enElReporte(falta)).asistencia).toMatchObject({
            descuento_porcentual: 0,
            descuento_original: 100
        });
        await cambiar(admin, (await llegada({ estado: 'PERMISO' })).id, true).expect(409);
    });

    test('sin descuento, 409; sin decir quitado o con un id malo, 400; si no existe o está anulada, 404', async () => {
        const puntual = await llegada();
        await cambiar(admin, puntual.id, true).expect(409);
        await cambiar(admin, puntual.id, undefined).expect(400);
        await cambiar(admin, 'abc', true).expect(400);
        const anulado = await conAtraso();
        await anulado.destroy();
        await cambiar(admin, anulado.id, true).expect(404);
    });

    test('el cajero no puede, aunque autorice asistencias', async () => {
        const atraso = await conAtraso();
        const res = await cambiar(cajero, atraso.id, true).expect(403);
        expect(res.body.permiso).toBe('asistencia.quitar_descuento');
    });

    test('el reporte cuenta las llegadas sin confirmar, también las puntuales', async () => {
        const puntual = await llegada();
        expect((await enElReporte(puntual)).empleado.sin_confirmar).toBe(1);
        await confirmar(cajero, USUARIOS.CAJERO).expect(200);
        expect((await enElReporte(puntual)).empleado.sin_confirmar).toBe(0);
    });
});
