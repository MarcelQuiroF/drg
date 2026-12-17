'use strict';

const { comoRol } = require('../soporte/api');
const { repetirCarrera } = require('../soporte/carreras');
const { sequelize } = require('../../src/models');

let mesero;
let cajero;

beforeAll(async () => {
    mesero = await comoRol('MESERO');
    cajero = await comoRol('CAJERO');
});

test('crear con el CI de otro cliente responde 409 (#64)', async () => {
    await mesero.post('/clientes').send({ nombre: 'Uno', ci: '64001' }).expect(201);
    await cajero.post('/clientes').send({ nombre: 'Dos', ci: '64001' }).expect(409);
});

test('editar permite conservar el CI propio y rechaza el de otro cliente (#64)', async () => {
    await cajero.post('/clientes').send({ nombre: 'Tres', ci: '64003' }).expect(201);
    const { body } = await mesero.post('/clientes').send({ nombre: 'Cuatro', ci: '64004' }).expect(201);
    const ruta = `/clientes/${body.id}`;
    await cajero.put(ruta).send({ nombre: 'Editado', ci: '64004' }).expect(200);
    await mesero.put(ruta).send({ ci: '64003' }).expect(409);
    const lista = await mesero.get('/clientes').query({ busqueda: '64004' }).expect(200);
    expect(lista.body).toEqual([expect.objectContaining({ id: body.id, nombre: 'Editado' })]);
});

test.each(['%', '_', '\\'])('buscar %s literalmente en nombre y CI (#64)', async (signo) => {
    const texto = `AB${signo}64`;
    const uno = await mesero
        .post('/clientes')
        .send({ nombre: `Uno ${texto}` })
        .expect(201);
    const dos = await cajero.post('/clientes').send({ nombre: 'Dos', ci: texto }).expect(201);
    await mesero.post('/clientes').send({ nombre: 'Otro ABX64' }).expect(201);
    const { body } = await cajero.get('/clientes').query({ busqueda: texto.toLowerCase() }).expect(200);
    expect(body.map((cliente) => cliente.id)).toEqual([dos.body.id, uno.body.id]);
});

describe('CI normalizado y único (#274)', () => {
    test('se guarda sin espacios y en mayúsculas; vacío queda sin CI', async () => {
        const { body } = await mesero.post('/clientes').send({ nombre: 'Normal', ci: ' 7700123 lp ' }).expect(201);
        expect(body.ci).toBe('7700123LP');
        const sinCi = await mesero.post('/clientes').send({ nombre: 'Sin CI', ci: '   ' }).expect(201);
        expect(sinCi.body.ci).toBeNull();
        await mesero.post('/clientes').send({ nombre: 'Otro sin CI', ci: '' }).expect(201);
        const editado = await cajero.put(`/clientes/${body.id}`).send({ ci: '7700124lp' }).expect(200);
        expect(editado.body.ci).toBe('7700124LP');
    });

    test.each(['7700125LP', '7700125LP ', '7700125lp', '7700125 LP'])(
        'el CI "%s" choca con 7700125LP al crear y al editar',
        async (ci) => {
            await cajero.post('/clientes').send({ nombre: 'Original', ci: '7700125LP' });
            const res = await mesero.post('/clientes').send({ nombre: 'Copia', ci }).expect(409);
            expect(res.body.message).toBe('Ya existe un cliente con ese CI.');
            const { body } = await mesero.post('/clientes').send({ nombre: 'Para editar' }).expect(201);
            await cajero.put(`/clientes/${body.id}`).send({ ci }).expect(409);
        }
    );

    test('un cliente borrado no impide volver a usar su CI', async () => {
        const { body } = await cajero.post('/clientes').send({ nombre: 'Se va', ci: '7700126LP' }).expect(201);
        const admin = await comoRol('ADMIN');
        await admin.delete(`/clientes/${body.id}`).expect(200);
        await mesero.post('/clientes').send({ nombre: 'Vuelve', ci: '7700126lp' }).expect(201);
    });

    test('dos altas simultáneas con el mismo CI dejan un solo cliente', async () => {
        const rondas = 10;
        const crear = (ci) => mesero.post('/clientes').send({ nombre: 'Carrera', ci });
        const estados = await repetirCarrera(rondas, (n) => [crear(`88000${n}LP`), crear(` 88000${n}lp`)]);
        expect(estados).toEqual(Array(rondas).fill([201, 409]));
        const [[{ filas }]] = await sequelize.query(
            'SELECT count(*)::int AS filas FROM cliente WHERE ci LIKE \'88000%\' AND "deletedAt" IS NULL'
        );
        expect(filas).toBe(rondas);
    });
});
