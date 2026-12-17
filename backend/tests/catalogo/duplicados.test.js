'use strict';

const xlsx = require('xlsx');
const { comoRol } = require('../soporte/api');
const { Categoria, Producto } = require('../../src/models');

let admin, primera, segunda;

beforeAll(async () => {
    admin = await comoRol('ADMIN');
    primera = (await Categoria.create({ nombre: 'Primera #55', tipo: 'PRODUCTO' })).id;
    segunda = (await Categoria.create({ nombre: 'Segunda #55', tipo: 'PRODUCTO' })).id;
});

function crear(nombre, cambios = {}) {
    return admin.post('/productos').send({ nombre, zona: 'COCINA', precio: 10, categorias: [primera], ...cambios });
}

test('una categoría compartida basta aunque el producto esté agotado (#55)', async () => {
    await crear('Pan de ajo', { estado: false }).expect(201);
    await crear('  PANde  AJO ', { categorias: [segunda, primera], zona: 'cocina' }).expect(409);
});

test('editar conserva las categorías omitidas, excluye al propio producto y revierte el conflicto', async () => {
    await crear('Té frío').expect(201);
    const { body } = await crear('Té verde').expect(201);
    const editar = (datos) => admin.put('/productos/' + body.id).send(datos);
    await editar({ precio: 15 }).expect(200);
    await editar({ nombre: 'TÉFRÍO' }).expect(409);
    expect((await Producto.findByPk(body.id)).nombre).toBe('Té verde');
});

test('se puede repetir en otra categoría o zona, pero no editar para que coincidan', async () => {
    await crear('Batido').expect(201);
    await crear('Batido', { zona: 'CAFETERIA' }).expect(201);
    const { body } = await crear('Batido', { categorias: [segunda] }).expect(201);
    await admin
        .put('/productos/' + body.id)
        .send({ categorias: [primera] })
        .expect(409);
});

test('un desactivado permite reutilizar el nombre y reactivarlo vuelve a validar', async () => {
    const { body } = await crear('Flan', { activado: false }).expect(201);
    await crear('Flan').expect(201);
    await admin
        .put('/productos/' + body.id)
        .send({ activado: true })
        .expect(409);
});

test.each(['catálogo', 'archivo'])('Excel informa la fila duplicada con el %s y revierte el lote', async (origen) => {
    const nombre = 'Excel ' + origen;
    if (origen === 'catálogo') await crear(nombre).expect(201);
    const inicial = origen === 'catálogo' ? 'Fila nueva' : nombre;
    const filas = [inicial, nombre.toUpperCase()].map((nombre) => ({
        nombre,
        zona: 'Cocina',
        precio: 10,
        categoria_id: primera
    }));
    const libro = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(libro, xlsx.utils.json_to_sheet(filas), 'Productos');
    const archivo = xlsx.write(libro, { type: 'buffer', bookType: 'xlsx' });
    const res = await admin
        .post('/importacion/productos')
        .attach('archivoExcel', archivo, 'productos.xlsx')
        .expect(400);
    expect(res.body.message).toMatch(/duplicado.*fila 3/i);
    expect(await Producto.count({ where: { nombre: inicial } })).toBe(0);
});
