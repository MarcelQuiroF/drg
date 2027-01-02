// Los buscadores encuentran con y sin tilde (#587). El menú de la caja en línea ya lo hacía.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { categoriasQueCoinciden, filtrarCatalogo } from '../js/catalogoCampos.js';
import { coincideCliente } from '../js/cliente.js';
import { filtrarEmpleados } from '../js/empleadoTextos.js';
import { filtrarEspacios } from '../js/espacioTextos.js';
import { catalogoSinInternet } from '../js/menuDeLaCaja.js';

const nombres = (lista) => lista.map((item) => item.nombre);

test('la caja sin internet encuentra productos y juegos sin escribir la tilde', () => {
    const foto = {
        productos: [
            { nombre: 'Café', zona: 'cafeteria' },
            { nombre: 'Té', zona: 'cafeteria', estado: false },
            { nombre: 'Café helado', zona: 'cocina' }
        ],
        juegos: [{ nombre: 'Dominó' }]
    };
    assert.deepEqual(nombres(catalogoSinInternet(foto, 'CAFETERIA', 'cafe')), ['Café']);
    assert.deepEqual(nombres(catalogoSinInternet(foto, 'JUEGOS', ' domino ')), ['Dominó']);
    assert.deepEqual(nombres(catalogoSinInternet(foto, 'CAFETERIA', '')), ['Café']);
});

test('Productos encuentra sin tilde en la lista y en las categorías', () => {
    const items = [{ nombre: 'Capuchino clásico', category: 'CAFETERIA', activado: true }];
    assert.equal(filtrarCatalogo(items, { busqueda: 'clasico' }).length, 1);

    const categorias = [
        { id: 1, nombre: 'Lácteos', tipo: 'PRODUCTO' },
        { id: 2, nombre: 'Lacrosse', tipo: 'JUEGO' }
    ];
    assert.deepEqual(nombres(categoriasQueCoinciden(categorias, false, 'lac')), ['Lácteos']);
    assert.deepEqual(nombres(categoriasQueCoinciden(categorias, false, 'lac', [{ id: 1 }])), []);
});

test('Pisos y mesas, Empleados y el cliente al reservar encuentran con y sin tilde', () => {
    const pisos = [{ nombre: 'Balcón', activo: true }];
    const empleados = [{ nombre: 'Ramón Prueba', ci: '111LP', activo: true }];
    const cliente = { nombre: 'Familia Pérez', telefono: '70000001' };
    for (const busqueda of ['balcon', 'balcón', 'BALCÓN']) {
        assert.equal(filtrarEspacios(pisos, { estado: 'all', busqueda }).length, 1, busqueda);
    }
    for (const busqueda of ['ramon', 'ramón']) {
        assert.equal(filtrarEmpleados(empleados, { estado: 'all', dia: 'all', busqueda }).length, 1, busqueda);
    }
    for (const busqueda of ['perez', 'pérez']) {
        assert.equal(coincideCliente(cliente, busqueda), true, busqueda);
    }
});
