import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    describirOperacion,
    idsPendientes,
    armarResolucion,
    tituloDeOrden,
    bsDeCentavos,
    fechaCorta
} from '../js/modules/adminSinConexion.js';

const nombres = { productos: { 7: 'Café' }, juegos: { 3: 'Catan' } };

test('los montos de la caja llegan en centavos', () => {
    assert.equal(bsDeCentavos(1050), 'Bs 10.50');
    assert.equal(bsDeCentavos(0), 'Bs 0.00');
});

test('describe lo que registró la caja con los nombres del catálogo', () => {
    const pedir = {
        tipo: 'PEDIR',
        datos: { lineas: [{ producto_id: 7, cantidad: 2, precio: 1000, comentario: 'Sin azúcar' }] }
    };
    assert.equal(describirOperacion(pedir, nombres), 'Pedir: 2 × Café (Bs 10.00) "Sin azúcar"');
    // Un producto que ya no está en los nombres se muestra por su id
    const otro = { tipo: 'PEDIR', datos: { lineas: [{ producto_id: 9, cantidad: 1, precio: 500 }] } };
    assert.equal(describirOperacion(otro, nombres), 'Pedir: 1 × Producto #9 (Bs 5.00)');
    assert.equal(
        describirOperacion({ tipo: 'PRESTAR_JUEGO', datos: { juego_id: 3, precio: 2000 } }, nombres),
        'Prestar: 1 × Catan (Bs 20.00)'
    );
    assert.equal(
        describirOperacion({
            tipo: 'COBRAR',
            datos: {
                pagos: [
                    { tipo: 'EFECTIVO', centavos: 1500 },
                    { tipo: 'QR', centavos: 500 }
                ],
                cierra: true
            }
        }),
        'Cobrar Bs 20.00 (EFECTIVO Bs 15.00 + QR Bs 5.00) y cerrar la orden'
    );
    assert.equal(
        describirOperacion({ tipo: 'DESCONTAR', datos: { monto: 0, porcentaje: 10, motivo: 'Demora', item: null } }),
        'Descuento de 10 % a toda la cuenta: "Demora"'
    );
    assert.equal(
        describirOperacion({
            tipo: 'DESCONTAR',
            datos: { monto: 250, porcentaje: 0, motivo: 'Frío', item: { tipo: 'producto', id: 4 } }
        }),
        'Descuento de Bs 2.50 a la línea de producto #4: "Frío"'
    );
    assert.equal(
        describirOperacion({ tipo: 'QUITAR', datos: { linea: { tipo: 'producto', uuid: 'a' }, cantidad: 1 } }),
        'Quitar 1 unidad de una línea de producto pedida sin internet'
    );
    assert.equal(describirOperacion({ tipo: 'ENTRADA', datos: { personas: 3 } }), 'Entrada: 3 personas');
    assert.equal(
        describirOperacion({ tipo: 'ABRIR_ORDEN', datos: { modo_juegos: 'ENTRADA', precio_entrada: 1000 } }),
        'Abrir la orden (entrada por persona a Bs 10.00)'
    );
});

const grupo = {
    orden: 'c9',
    orden_id: null,
    mesa: { id: 3, nombre: 'Mesa 3' },
    operaciones: [
        { id: 1, estado: 'CONFLICTO', avisos: [], resuelta_en: null },
        { id: 2, estado: 'APLICADA', avisos: [{ codigo: 'HORA_CORREGIDA' }], resuelta_en: null },
        { id: 3, estado: 'APLICADA', avisos: [], resuelta_en: null },
        { id: 4, estado: 'DESCARTADA', avisos: [], resuelta_en: '2026-12-17T20:00:00Z' }
    ]
};

test('se resuelven juntas las pendientes de la orden: conflictos y avisos sin revisar', () => {
    assert.deepEqual(idsPendientes(grupo), [1, 2]);
    assert.deepEqual(armarResolucion(grupo, '  Se cobró a mano.  '), { operaciones: [1, 2], nota: 'Se cobró a mano.' });
    assert.throws(() => armarResolucion(grupo, '   '), /nota/);
});

test('el día se muestra como en la pantalla del día', () => {
    assert.equal(fechaCorta('2026-12-17'), '17/12/2026');
    assert.equal(fechaCorta(undefined), '—');
});

test('el título dice qué orden y qué mesa', () => {
    assert.equal(tituloDeOrden(grupo), 'Orden abierta sin internet · Mesa 3');
    assert.equal(tituloDeOrden({ ...grupo, orden_id: 120, mesa: null }), 'Orden #120 · mesa sin dato');
    assert.equal(
        tituloDeOrden({ ...grupo, orden: '999', orden_id: null, mesa: null }),
        'Orden #999 (no está en el servidor) · mesa sin dato'
    );
});
