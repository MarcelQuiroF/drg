'use strict';

const { comoRol } = require('../soporte/api');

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
