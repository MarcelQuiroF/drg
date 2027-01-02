'use strict';

// Mesas, pisos y catálogo solo aceptan los campos previstos y datos coherentes (#584).
const { comoRol } = require('../soporte/api');
const { mesaLibre, tamano, juegoConPrecio } = require('../soporte/datos');
const { Mesa, Piso, Producto } = require('../../src/models');

let admin;
let mesero;

beforeAll(async () => {
    admin = await comoRol('ADMIN');
    mesero = await comoRol('MESERO');
});

const plantaBaja = () => Piso.findOne({ where: { numero: 0 }, rejectOnEmpty: true });

describe('solo se escriben los campos previstos', () => {
    test('editar una mesa no cambia su estado: la que tiene una orden abierta sigue ocupada', async () => {
        const mesa = await mesaLibre();
        expect((await mesero.post('/ordenes').send({ mesa_id: mesa.id })).status).toBe(201);

        const res = await admin.put(`/mesas/${mesa.id}`).send({ estado: 0, nombre: 'Ocupada' });

        expect(res.status).toBe(200);
        await mesa.reload();
        expect(mesa.nombre).toBe('Ocupada');
        expect(mesa.estado).toBe(1);
    });

    test('al crear una mesa o un piso se ignoran el estado y el id', async () => {
        const piso = await plantaBaja();
        const mesa = await admin
            .post('/mesas')
            .send({ id: 5000, estado: 1, nombre: 'Nueva', numero: 801, piso_id: piso.id });
        expect(mesa.status).toBe(201);
        expect(mesa.body.id).not.toBe(5000);
        expect(mesa.body.estado).toBe(0);

        const nuevo = await admin.post('/pisos').send({ id: 5000, nombre: 'Terraza', numero: 801 });
        expect(nuevo.status).toBe(201);
        expect(nuevo.body.id).not.toBe(5000);
    });

    test('al crear un producto o un juego se ignoran el id y el estado de agotado', async () => {
        const producto = await admin
            .post('/productos')
            .send({ id: 5000, estado: false, nombre: 'Api de prueba', zona: 'CAFETERIA', precio: 5 });
        expect(producto.status).toBe(201);
        expect(producto.body.id).not.toBe(5000);
        expect(producto.body.estado).toBe(true);

        const juego = await admin.post('/juegos').send({
            id: 5000,
            nombre: 'Juego con id',
            tamano_id: (await tamano('Chico')).id,
            jugadores_min: 2,
            jugadores_max: 4,
            tiempo_partida: 30
        });
        expect(juego.status).toBe(201);
        expect(juego.body.id).not.toBe(5000);
    });
});

describe('el mínimo no puede superar al máximo', () => {
    test('en una mesa, al crearla y al cambiar solo el mínimo', async () => {
        const piso = await plantaBaja();
        const creada = await admin
            .post('/mesas')
            .send({ nombre: 'Al revés', numero: 802, piso_id: piso.id, cantidadMinima: 9, cantidadMaxima: 2 });
        expect(creada.status).toBe(400);

        const mesa = await mesaLibre();
        const res = await admin.put(`/mesas/${mesa.id}`).send({ cantidadMinima: 9 });
        expect(res.status).toBe(400);
        expect(res.body.message).toBe('La capacidad máxima no puede ser menor a la mínima.');
    });

    test('en un juego, al cambiar solo el mínimo', async () => {
        const juego = await juegoConPrecio('Juego de cuatro', 10);

        const res = await admin.put(`/juegos/${juego.id}`).send({ jugadores_min: 99 });

        expect(res.status).toBe(400);
        expect(res.body.message).toBe('Jugadores max no puede ser menor que min');
    });

    // De regresión: pasa también sin el arreglo
    test('un dato viejo mal cargado no impide desactivar la mesa ni anular el juego', async () => {
        const mesa = await mesaLibre();
        await Mesa.update({ cantidadMinima: 9 }, { where: { id: mesa.id }, validate: false });
        expect((await admin.put(`/mesas/${mesa.id}`).send({ activo: false })).status).toBe(200);

        const juego = await juegoConPrecio('Juego viejo', 10);
        await juego.update({ jugadores_min: 99 }, { validate: false });
        expect((await admin.put(`/juegos/${juego.id}`).send({ activado: false })).status).toBe(200);
    });
});

describe('precio de un producto', () => {
    test.each([0.001, 10.555, '10.555'])('rechaza %p al crear', async (precio) => {
        const res = await admin.post('/productos').send({ nombre: `Precio ${precio}`, zona: 'COCINA', precio });

        expect(res.status).toBe(400);
        expect(res.body.message).toBe('El precio puede tener como máximo 2 decimales.');
    });

    test('rechaza más de 2 decimales al editar y no cambia el guardado', async () => {
        const producto = await Producto.create({ nombre: 'Té de prueba', zona: 'CAFETERIA', precio: 8 });

        const res = await admin.put(`/productos/${producto.id}`).send({ precio: 10.555 });

        expect(res.status).toBe(400);
        expect(Number((await producto.reload()).precio)).toBe(8);
    });

    // De regresión: los precios válidos siguen entrando
    test.each([0, 10.5, '12.50', 99999999.99, 0.1 + 0.2])('acepta %p', async (precio) => {
        const res = await admin.post('/productos').send({ nombre: `Vale ${precio}`, zona: 'COCINA', precio });

        expect(res.status).toBe(201);
    });
});
