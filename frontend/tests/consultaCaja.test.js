import { test } from 'node:test';
import assert from 'node:assert/strict';
import { consultaFoto } from '../js/consultaCaja.js';

const foto = {
    mesas: [{ id: 4, numero: 7, nombre: 'Dragón', piso_id: 2, estado: 1 }],
    pisos: [{ id: 2, nombre: 'Terraza' }],
    productos: [{ nombre: 'Té', precio: '15.00' }],
    juegos: [
        { nombre: 'Dados', precio: '30.00' },
        { nombre: 'Fichas', precio: null }
    ],
    ordenes: [
        {
            id: 8,
            mesa_id: 4,
            mesa_numero: 7,
            total: 27,
            pagado: 5,
            productos: [
                { id: 1, cantidad: 2, precio_unitario: '10.00', Producto: { nombre: 'Té' }, comentario: 'Sin <azúcar>' }
            ],
            juegos: [
                {
                    id: 1,
                    cantidad: 1,
                    precio_unitario: '12.00',
                    Juego: { nombre: 'Dados' },
                    tipo: 'PRESTAMO',
                    comentario: 'Caja azul'
                },
                { id: 2, cantidad: 3, precio_unitario: '0.00', Juego: null, tipo: 'ENTRADA' }
            ],
            descuentos: [
                { monto: '3.00', porcentaje: '0.00', comentario: 'Promoción' },
                { contenedor_juego_id: 1, porcentaje: '10', monto: null },
                { contenedor_producto_id: 1, monto: '2.00' }
            ]
        }
    ]
};

test('la consulta separa precios guardados y catálogo, identifica cada descuento y muestra el pago registrado', () => {
    const [orden, mesas, productos, juegos] = consultaFoto(foto);
    assert.equal(orden.titulo, 'Mesa 7 · Dragón · Terraza · Orden #8');
    assert.deepEqual(orden.filas, [
        '2 × Té · Bs 10.00 por unidad · Sin <azúcar>',
        '1 × Dados · Bs 12.00 por unidad · Caja azul',
        '3 × Entrada · Bs 0.00 por unidad',
        'Descuento · Orden completa · Bs 3.00 · Promoción',
        'Descuento · Dados · 10%',
        'Descuento · Té · Bs 2.00',
        'Total al momento de la foto · Bs 27',
        'Pagos registrados · Bs 5'
    ]);
    assert.deepEqual(mesas.filas, ['Mesa 7 · Dragón · Terraza · En uso']);
    assert.deepEqual(productos.filas, ['Té · Bs 15.00']);
    assert.deepEqual(juegos.filas, ['Dados · Bs 30.00', 'Fichas · Sin precio']);
});

test('la consulta conserva órdenes sin mesa activa y explica la ausencia de órdenes', () => {
    assert.equal(consultaFoto({ ...foto, mesas: [] })[0].titulo, 'Mesa 7 · Orden #8');
    assert.deepEqual(consultaFoto({ ...foto, ordenes: [] })[0].filas, ['No hay órdenes abiertas.']);
});
