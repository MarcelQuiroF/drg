'use strict';

const xlsx = require('xlsx');
const { Op } = require('sequelize');
const { repetirCarrera } = require('../soporte/carreras');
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

// Planilla de importación con una fila por nombre, todas en la zona Cocina y la primera categoría
function planilla(nombres) {
    const filas = nombres.map((nombre) => ({ nombre, zona: 'Cocina', precio: 10, categoria_id: primera }));
    const libro = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(libro, xlsx.utils.json_to_sheet(filas), 'Productos');
    return xlsx.write(libro, { type: 'buffer', bookType: 'xlsx' });
}

function importar(nombres) {
    return admin.post('/importacion/productos').attach('archivoExcel', planilla(nombres), 'productos.xlsx');
}

test.each(['catálogo', 'archivo'])('Excel informa la fila duplicada con el %s y revierte el lote', async (origen) => {
    const nombre = 'Excel ' + origen;
    if (origen === 'catálogo') await crear(nombre).expect(201);
    const inicial = origen === 'catálogo' ? 'Fila nueva' : nombre;
    const res = await importar([inicial, nombre.toUpperCase()]).expect(400);
    expect(res.body.message).toMatch(/duplicado.*fila 3/i);
    expect(await Producto.count({ where: { nombre: inicial } })).toBe(0);
});

test('el nombre se compara sin tildes, mayúsculas ni espacios (#273)', async () => {
    await crear('Café con leche').expect(201);
    await crear('CAFE CON LECHE').expect(409);
    await crear('Cafeconleche').expect(409);
    await crear('Café con leche y canela').expect(201);
});

const filasDe = (nombre) => Producto.count({ where: { nombre: { [Op.iLike]: nombre } } });

test('dos altas simultáneas del mismo producto dejan una sola fila (#273)', async () => {
    const rondas = 10;
    const estados = await repetirCarrera(rondas, (n) => [crear('Carrera ' + n), crear('carrera  ' + n)]);
    expect(estados).toEqual(Array(rondas).fill([201, 409]));
    expect(await filasDe('carrera%')).toBe(rondas);
});

test('renombrar y crear a la vez con el mismo nombre deja uno solo (#273)', async () => {
    const rondas = 10;
    const ids = [];
    for (let n = 1; n <= rondas; n++) ids.push((await crear('Antes ' + n).expect(201)).body.id);
    const estados = await repetirCarrera(rondas, (n) => [
        admin.put('/productos/' + ids[n - 1]).send({ nombre: 'Choque ' + n }),
        crear('Choque ' + n)
    ]);
    // Gana uno (200 al renombrar o 201 al crear) y el otro recibe 409
    for (const ronda of estados) expect(ronda.filter((estado) => estado === 409)).toHaveLength(1);
    expect(await filasDe('choque%')).toBe(rondas);
});

test('dos importaciones simultáneas con los mismos nombres dejan un solo lote (#273)', async () => {
    const rondas = 5;
    const mensajes = [];
    const estados = await repetirCarrera(rondas, (n) => {
        const nombres = ['Lote A ' + n, 'Lote B ' + n];
        return [importar(nombres), importar([...nombres].reverse())].map((pedido) =>
            pedido.then((res) => {
                if (res.status !== 200) mensajes.push(res.body.message);
                return res;
            })
        );
    });
    expect(estados).toEqual(Array(rondas).fill([200, 400]));
    // La que espera encuentra el duplicado. Van en distinto orden: si los bloqueos no se tomaran ordenados,
    // la que pierde podría caer por deadlock en lugar de por duplicado
    for (const mensaje of mensajes) expect(mensaje).toMatch(/duplicado/i);
    expect(await filasDe('lote%')).toBe(2 * rondas);
});

test('cambiar solo el precio de un duplicado que ya estaba en la base responde 200 (#273)', async () => {
    // Duplicados de antes de #55, cuando la importación los permitía: se crean directo en la base
    const viejos = [];
    for (const nombre of ['Sándwich viejo', 'SANDWICH VIEJO']) {
        const producto = await Producto.create({ nombre, zona: 'COCINA', precio: 10 });
        await producto.addCategoria(primera);
        viejos.push(producto);
    }
    const editar = (datos) => admin.put('/productos/' + viejos[0].id).send(datos);

    await editar({ precio: 7 }).expect(200);
    // El formulario del admin manda todos los campos aunque solo cambie el precio
    await editar({ nombre: 'Sándwich viejo', zona: 'COCINA', activado: true, categorias: [primera], precio: 8 }).expect(
        200
    );
    await editar({ imagen: null, categorias: [] }).expect(200);
    expect(Number((await Producto.findByPk(viejos[0].id)).precio)).toBe(8);

    // Volver a ponerle la categoría que comparte con el otro sí crea un duplicado nuevo: se valida
    await editar({ categorias: [primera] }).expect(409);
});
