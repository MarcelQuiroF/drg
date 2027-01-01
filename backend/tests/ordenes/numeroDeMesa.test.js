'use strict';

// La mesa se escribe por su número, "Mesa 1", y con el piso solo cuando el número se repite (#521).
const { comoRol, USUARIOS } = require('../soporte/api');
const { Mesa, Piso, Producto, Cliente, sequelize } = require('../../src/models');

// Números que no usan el seed ni las otras pruebas
const SOLO = 801;
const REPETIDO = 802;

let cajero;
let mesero;
let admin;
let planta;
let alto;
let sola;
let abajo;
let arriba;

const crearMesa = (piso, numero, nombre) => Mesa.create({ nombre, numero, piso_id: piso.id, cantidadMaxima: 2 });

beforeAll(async () => {
    cajero = await comoRol('CAJERO');
    mesero = await comoRol('MESERO');
    admin = await comoRol('ADMIN');
    await sequelize.query('DELETE FROM jornada');
    await cajero
        .post('/jornadas')
        .send({ ...USUARIOS.CAJERO, monto_inicial: 200 })
        .expect(201);
    planta = await Piso.create({ nombre: 'Planta de prueba', numero: 81 });
    alto = await Piso.create({ nombre: 'Altillo de prueba', numero: 82 });
    sola = await crearMesa(planta, SOLO, 'La del rincón');
    abajo = await crearMesa(planta, REPETIDO, 'Ventana');
    arriba = await crearMesa(alto, REPETIDO, 'Barra');
});

const etiquetaEnMesas = async (id) => (await cajero.get('/mesas').expect(200)).body.find((m) => m.id === id).etiqueta;

describe('GET /mesas', () => {
    test('dice "Mesa N", sin el nombre ni el id', async () => {
        expect(await etiquetaEnMesas(sola.id)).toBe('Mesa 801');
    });

    test('con el número en dos pisos agrega el piso', async () => {
        expect(await etiquetaEnMesas(abajo.id)).toBe('Mesa 802 · Planta de prueba');
        expect(await etiquetaEnMesas(arriba.id)).toBe('Mesa 802 · Altillo de prueba');
    });

    test('una mesa desactivada no obliga a la otra a decir el piso', async () => {
        await arriba.update({ activo: false });
        try {
            expect(await etiquetaEnMesas(abajo.id)).toBe('Mesa 802');
            expect(await etiquetaEnMesas(arriba.id)).toBe('Mesa 802 · Altillo de prueba');
        } finally {
            await arriba.update({ activo: true });
        }
    });
});

test('la orden, la comanda y los datos para trabajar sin internet traen la misma etiqueta', async () => {
    const producto = await Producto.create({ nombre: 'Nachos de la mesa 802', precio: 30, zona: 'COCINA' });
    const { body } = await mesero.post('/ordenes').send({ mesa_id: arriba.id }).expect(201);
    const orden_id = body.orden.id;
    const linea = await mesero
        .post('/ordenes-productos')
        .send({ orden_id, producto_id: producto.id, cantidad: 1 })
        .expect(201);
    const esperada = 'Mesa 802 · Altillo de prueba';

    expect((await mesero.get(`/ordenes/${orden_id}`).expect(200)).body.Mesa.etiqueta).toBe(esperada);
    const abiertas = (await mesero.get('/ordenes').query({ mesa_id: arriba.id }).expect(200)).body;
    expect(abiertas[0].Mesa.etiqueta).toBe(esperada);
    const { comandas } = (await mesero.get('/comandas').expect(200)).body;
    expect(comandas.find((c) => c.id === linea.body.id).mesa.etiqueta).toBe(esperada);
    const foto = (await cajero.get('/sin-conexion/foto').expect(200)).body;
    expect(foto.mesas.find((m) => m.id === arriba.id).etiqueta).toBe(esperada);
    const dia = (await admin.get('/reportes/ordenes').expect(200)).body;
    expect(dia.ordenes.find((o) => o.id === orden_id).mesa.etiqueta).toBe(esperada);
});

test('la reserva y sus avisos nombran la mesa por su número', async () => {
    const cliente = await Cliente.create({ nombre: 'Cliente de prueba', telefono: '70000801' });
    const hora = new Date(Date.now() + 48 * 60 * 60 * 1000).toISOString();
    const datos = { cliente_id: cliente.id, mesa_id: sola.id, hora, cantidad_personas: 5 };

    const creada = await cajero.post('/reservas').send(datos).expect(201);
    expect(creada.body.aviso).toBe('La reserva es para 5 personas y la Mesa 801 tiene capacidad para 2.');
    const lista = (await cajero.get('/reservas').expect(200)).body;
    expect(lista.find((r) => r.mesa_id === sola.id).Mesa.etiqueta).toBe('Mesa 801');

    await sola.update({ activo: false });
    const rechazada = await cajero.post('/reservas').send(datos).expect(409);
    expect(rechazada.body.message).toBe('La Mesa 801 está desactivada: elige otra mesa.');
});
