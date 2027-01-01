import { test } from 'node:test';
import assert from 'node:assert/strict';

import {
    cuerpoDeLaMesa,
    cuerpoDelPiso,
    filtrarEspacios,
    mesasActivasDelPiso,
    pisosParaElegir,
    problemaDeLaMesa,
    problemaDelPiso,
    textoCapacidad
} from '../js/espacioTextos.js';

const mesas = [
    { id: 1, nombre: 'Mesa 1 (Ventana)', piso_id: 1, activo: true, Piso: { nombre: 'Planta Baja' } },
    { id: 2, nombre: 'Mesa 2', piso_id: 1, activo: false, Piso: { nombre: 'Planta Baja' } },
    { id: 3, nombre: 'Mesa 3', piso_id: 2, activo: true, Piso: { nombre: 'Primer Piso' } }
];

test('la capacidad se dice en palabras', () => {
    assert.equal(textoCapacidad({ cantidadMinima: 2, cantidadMaxima: 4 }), '2 a 4 personas');
    assert.equal(textoCapacidad({ cantidadMinima: 4, cantidadMaxima: 4 }), '4 personas');
    assert.equal(textoCapacidad({ cantidadMinima: 1, cantidadMaxima: 1 }), '1 persona');
    assert.equal(textoCapacidad({ cantidadMinima: null, cantidadMaxima: 6 }), '6 personas');
});

test('se busca por el nombre de la mesa o del piso y se filtra por estado', () => {
    const ids = (filtro) => filtrarEspacios(mesas, filtro).map((m) => m.id);
    assert.deepEqual(ids({ estado: 'active', busqueda: '' }), [1, 3]);
    assert.deepEqual(ids({ estado: 'inactive', busqueda: '' }), [2]);
    assert.deepEqual(ids({ estado: 'all', busqueda: ' planta ' }), [1, 2]);
    assert.deepEqual(ids({ estado: 'all', busqueda: 'ventana' }), [1]);
});

test('la columna "Mesas" cuenta solo las activas del piso', () => {
    assert.equal(mesasActivasDelPiso(mesas, 1), 1);
    assert.equal(mesasActivasDelPiso(mesas, 9), 0);
});

test('solo se ofrecen pisos activos, más el de la mesa que se edita', () => {
    const pisos = [
        { id: 1, activo: true },
        { id: 2, activo: false },
        { id: 3, activo: false }
    ];
    assert.deepEqual(
        pisosParaElegir(pisos).map((p) => p.id),
        [1]
    );
    assert.deepEqual(
        pisosParaElegir(pisos, { piso_id: 2 }).map((p) => p.id),
        [1, 2]
    );
});

test('de un piso se nombra solo lo que falta, y el nivel 0 vale', () => {
    assert.equal(problemaDelPiso({ nombre: 'Planta Baja', numero: '0' }), '');
    assert.equal(problemaDelPiso({ nombre: ' ', numero: '1' }), 'Falta el nombre.');
    assert.equal(problemaDelPiso({ nombre: '', numero: '' }), 'Faltan el nombre y el nivel.');
    assert.equal(problemaDelPiso({ nombre: 'A', numero: '1.5' }), 'El nivel es un número entero.');
});

test('de una mesa se nombra solo lo que falta y se revisan las personas', () => {
    const mesa = { nombre: 'Mesa 10', numero: '10', piso: '1', minimo: '1', maximo: '4' };
    assert.equal(problemaDeLaMesa(mesa), '');
    assert.equal(problemaDeLaMesa({ ...mesa, numero: '' }), 'Falta el número.');
    assert.equal(problemaDeLaMesa({ ...mesa, minimo: '0' }), 'El mínimo es de 1 persona.');
    assert.equal(problemaDeLaMesa({ ...mesa, minimo: '5' }), 'El mínimo no puede ser mayor que el máximo.');
});

test('los cuerpos de piso y mesa llevan el «Estado» elegido (#520)', () => {
    assert.deepEqual(cuerpoDelPiso({ nombre: 'Altillo', numero: '2', activo: false }), {
        nombre: 'Altillo',
        numero: 2,
        activo: false
    });
    const mesa = { nombre: 'Mesa 3', numero: '3', piso: '1', minimo: '1', maximo: '4' };
    assert.deepEqual(cuerpoDeLaMesa({ ...mesa, activo: true }), {
        nombre: 'Mesa 3',
        numero: 3,
        piso_id: 1,
        cantidadMinima: 1,
        cantidadMaxima: 4,
        activo: true
    });
    assert.equal(cuerpoDeLaMesa({ ...mesa, activo: false }).activo, false);
});
