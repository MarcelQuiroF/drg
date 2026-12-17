'use strict';

// Migración de #275 con datos, no solo en una base vacía: up → down → up sin perder filas. Deja un
// solo horario vigente por empleado y día (el de id más alto, el que la app ya usaba), normaliza el
// día de los vigentes y crea el índice único parcial. Jest corre los archivos de a uno
// (maxWorkers: 1), así que este archivo puede bajar y volver a subir la migración; la deja migrada.
const { Sequelize } = require('sequelize');
const { sequelize, Empleado, Asistencia } = require('../../src/models');
const migracion = require('../../src/migrations/20261217110000-un-horario-vigente-por-dia');

const qi = sequelize.getQueryInterface();
const INDICE = 'horario_un_vigente_por_dia';

const filas = async (sql, replacements) => (await sequelize.query(sql, { replacements }))[0];
const contar = async (tabla) => (await filas(`SELECT count(*)::int AS n FROM ${tabla}`))[0].n;
const hayIndice = async () =>
    (await filas('SELECT 1 FROM pg_indexes WHERE indexname = :INDICE', { INDICE })).length === 1;
const horario = async (empleadoId, dia, horaEntrada, borrado = false) =>
    (
        await filas(
            `INSERT INTO horario (empleado_id, dia, hora_entrada, hora_salida, "createdAt", "updatedAt", "deletedAt")
             VALUES (:empleadoId, :dia, :horaEntrada, '20:00', now(), now(), ${borrado ? 'now()' : 'NULL'})
             RETURNING id`,
            { empleadoId, dia, horaEntrada }
        )
    )[0].id;
const estado = async (id) =>
    (await filas('SELECT dia, "deletedAt" IS NULL AS vigente FROM horario WHERE id = :id', { id }))[0];

let empleado;
let otro;

beforeAll(async () => {
    const crear = (n) =>
        Empleado.create({
            nombre: `Migración horario ${n}`,
            ci: `92750${n}LP`,
            contrasenia: 'no-se-usa',
            rol: 'MESERO'
        });
    empleado = await crear(1);
    otro = await crear(2);
});

test('down quita el índice y no borra filas', async () => {
    const antes = await contar('horario');
    await migracion.down(qi, Sequelize);
    expect(await hayIndice()).toBe(false);
    expect(await contar('horario')).toBe(antes);
});

describe('up con varias versiones vigentes del mismo día', () => {
    let ids;
    let asistencia;

    beforeAll(async () => {
        // Lo que dejaba #61: el lunes se cambió dos veces y la primera versión tiene una asistencia
        ids = {
            lunesViejo: await horario(empleado.id, 'LUNES', '08:00'),
            lunesMedio: await horario(empleado.id, 'LUNES', '09:00'),
            lunesNuevo: await horario(empleado.id, 'LUNES', '10:00'),
            // Escrito a mano, sin normalizar: es el mismo día que el de abajo
            miercolesAMano: await horario(empleado.id, ' miércoles', '08:00'),
            miercoles: await horario(empleado.id, 'MIERCOLES', '09:00'),
            // No son duplicados: otro empleado, otro día, una fila ya borrada
            lunesDeOtro: await horario(otro.id, 'LUNES', '08:00'),
            martes: await horario(empleado.id, 'MARTES', '08:00'),
            lunesBorrado: await horario(empleado.id, 'LUNES', '07:00', true)
        };
        asistencia = await Asistencia.create({
            empleado_id: empleado.id,
            horario_id: ids.lunesViejo,
            estado: 'PRESENTE',
            fecha_hora_llegada: new Date('2024-01-01T12:05:00Z'),
            aprobado: true
        });
    });

    test('deja vigente el de id más alto de cada día, borra los demás de forma lógica y no pierde filas', async () => {
        const antes = await contar('horario');
        await migracion.up(qi, Sequelize);

        expect(await hayIndice()).toBe(true);
        expect(await contar('horario')).toBe(antes);
        expect(await estado(ids.lunesViejo)).toEqual({ dia: 'LUNES', vigente: false });
        expect(await estado(ids.lunesMedio)).toEqual({ dia: 'LUNES', vigente: false });
        expect(await estado(ids.lunesNuevo)).toEqual({ dia: 'LUNES', vigente: true });
        expect(await estado(ids.miercolesAMano)).toEqual({ dia: 'MIERCOLES', vigente: false });
        expect(await estado(ids.miercoles)).toEqual({ dia: 'MIERCOLES', vigente: true });
        expect(await estado(ids.lunesDeOtro)).toEqual({ dia: 'LUNES', vigente: true });
        expect(await estado(ids.martes)).toEqual({ dia: 'MARTES', vigente: true });
        expect(await estado(ids.lunesBorrado)).toEqual({ dia: 'LUNES', vigente: false });
    });

    test('la asistencia sigue apuntando a su horario original', async () => {
        const fila = await Asistencia.findByPk(asistencia.id, {
            include: [{ association: 'Horario', paranoid: false }]
        });
        expect(fila.horario_id).toBe(ids.lunesViejo);
        expect(fila.Horario.hora_entrada).toBe('08:00:00');
    });
});

test('up → down → up no pierde filas ni cambia cuál está vigente', async () => {
    const vigentes = async () =>
        (await filas('SELECT id FROM horario WHERE "deletedAt" IS NULL ORDER BY id')).map((h) => h.id);
    const antes = [await contar('horario'), await vigentes()];
    await migracion.down(qi, Sequelize);
    await migracion.up(qi, Sequelize);
    expect(await hayIndice()).toBe(true);
    expect([await contar('horario'), await vigentes()]).toEqual(antes);
});

test('con la migración arriba, la base rechaza un segundo horario vigente aunque no pase por el servicio', async () => {
    await expect(horario(empleado.id, 'LUNES', '11:00')).rejects.toMatchObject({
        name: 'SequelizeUniqueConstraintError',
        parent: { constraint: INDICE }
    });
    // Uno borrado no cuenta
    await expect(horario(empleado.id, 'LUNES', '11:00', true)).resolves.toEqual(expect.any(Number));
});
