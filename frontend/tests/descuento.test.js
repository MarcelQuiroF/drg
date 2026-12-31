import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
    MOTIVO_CANJE,
    armarPedido,
    descuentosDeLinea,
    descuentosGenerales,
    huellaDelPedido,
    lineasParaDescuento,
    mensajeDeError,
    nombreDeLinea,
    seConfirma,
    textoDescontado,
    textoDescuento,
    textoSaldo,
    textoValorCanje,
    tipoDeItem
} from '../js/descuento.js';

const CLAVE = '5c0a7f3e-2b1d-4e8a-9c6f-0d3b7e1a4f22';
const base = { ordenId: 12, tipo: 'M', valor: '15', motivo: 'Cumpleaños', clave: CLAVE };

test('un descuento de toda la cuenta va a /descuento con la clave y sin ítem', () => {
    const { ruta, cuerpo } = armarPedido(base);
    assert.equal(ruta, '/ordenes/12/descuento');
    assert.deepEqual(cuerpo, { monto: 15, comentario: 'Cumpleaños', clave: CLAVE });
});

test('un porcentaje se manda como porcentaje, y un descuento de un ítem lleva su línea', () => {
    const { cuerpo } = armarPedido({ ...base, tipo: 'P', valor: '10', item: { tipo: 'juego', id: 7, texto: 'x' } });
    assert.deepEqual(cuerpo, {
        porcentaje: 10,
        comentario: 'Cumpleaños',
        item: { tipo: 'juego', id: 7 },
        clave: CLAVE
    });
});

test('un canje va a /canjes con el número normalizado y las monedas, sin monto ni porcentaje (#382)', () => {
    const { ruta, cuerpo } = armarPedido({
        ...base,
        valor: '', // el campo no se ve al canjear: el servidor calcula los Bs
        motivo: MOTIVO_CANJE,
        canje: { telefono: '7123 4567', puntos: '2' }
    });
    assert.equal(ruta, '/ordenes/12/canjes');
    assert.deepEqual(cuerpo, {
        comentario: 'Canje de Dragomonedas',
        clave: CLAVE,
        telefono: '71234567',
        puntos: 2
    });
});

test('los Bs de un canje se muestran mientras se escriben las monedas', () => {
    assert.equal(textoValorCanje(20, ''), '1 Dragomoneda = Bs 20.00');
    assert.equal(textoValorCanje(20, '3'), '3 Dragomonedas = Bs 60.00');
    assert.equal(textoValorCanje(0.1, '3'), '3 Dragomonedas = Bs 0.30');
    // Algo que no son monedas muestra cuánto vale una
    for (const puntos of ['0', '-2', '1.5', 'abc'])
        assert.equal(textoValorCanje(20, puntos), '1 Dragomoneda = Bs 20.00');
});

test('solo los dos avisos del servidor se aplican igual con un segundo clic', () => {
    assert.equal(seConfirma('DESCUENTO_SUPERA_TOTAL'), true);
    assert.equal(seConfirma('CANJE_CON_SOBRANTE'), true);
    assert.equal(seConfirma('MONEDAS_DE_MAS'), false);
    assert.equal(seConfirma(undefined), false);
});

test('la clave es la misma en cada reintento y "confirmar" solo se agrega cuando se pide', () => {
    const primero = armarPedido(base);
    const otra = armarPedido(base);
    assert.equal(primero.cuerpo.clave, otra.cuerpo.clave);
    assert.equal('confirmar' in primero.cuerpo, false);
    const confirmado = armarPedido({ ...base, confirmar: true });
    assert.equal(confirmado.cuerpo.confirmar, true);
    assert.equal(confirmado.cuerpo.clave, CLAVE);
    // El aviso del total (#39) vale solo para el mismo pedido: confirmado o no, tiene la misma huella
    assert.equal(huellaDelPedido(primero), huellaDelPedido(confirmado));
    assert.notEqual(huellaDelPedido(primero), huellaDelPedido(armarPedido({ ...base, valor: '16' })));
    assert.notEqual(huellaDelPedido(primero), huellaDelPedido(armarPedido({ ...base, motivo: 'Otro motivo' })));
});

test('rechaza lo que el servidor rechazaría, con un mensaje claro', () => {
    const mensaje = (cambios) => {
        try {
            armarPedido({ ...base, ...cambios });
        } catch (error) {
            return error.message;
        }
        return null;
    };
    assert.match(mensaje({ valor: '' }), /valor válido/);
    assert.match(mensaje({ valor: '0' }), /valor válido/);
    assert.match(mensaje({ valor: 'abc' }), /valor válido/);
    assert.match(mensaje({ tipo: 'P', valor: '12.5' }), /entero de 1 a 100/);
    assert.match(mensaje({ tipo: 'P', valor: '150' }), /entero de 1 a 100/);
    assert.match(mensaje({ valor: '1.234' }), /2 decimales/);
    assert.match(mensaje({ motivo: ' a ' }), /motivo es obligatorio/);
    assert.match(mensaje({ motivo: 'x'.repeat(256) }), /255/);
    assert.match(mensaje({ canje: { telefono: '123', puntos: '5' } }), /celular boliviano/);
    assert.match(mensaje({ canje: { telefono: '5491123456789', puntos: '5' } }), /extranjero con \+/);
    assert.match(mensaje({ canje: { telefono: '71234567', puntos: '' } }), /Dragomonedas/);
    assert.match(mensaje({ canje: { telefono: '71234567', puntos: '2.5' } }), /entero/);
    assert.match(mensaje({ canje: { telefono: '71234567', puntos: '0' } }), /entero/);
    assert.equal(mensaje({ valor: '12,50' }), null); // la coma decimal también se entiende
});

test('solo se ofrecen las líneas sin unidades pagadas, con el 4 × Nombre de la orden', () => {
    const cuenta = {
        productos: [
            { id: 31, nombre: 'Cappuccino', cantidad: 2, pagadas: 0 },
            { id: 32, nombre: 'Té', cantidad: 1, pagadas: 1 }
        ],
        juegos: [
            { id: 7, nombre: 'Catan', cantidad: 1, pagadas: 0, tipo: 'PRESTAMO' },
            { id: 8, nombre: 'Entrada', cantidad: 4, pagadas: 0, tipo: 'ENTRADA' }
        ]
    };
    assert.deepEqual(lineasParaDescuento(cuenta), [
        { tipo: 'producto', id: 31, texto: '2 × Cappuccino' },
        { tipo: 'juego', id: 7, texto: '1 × Catan' },
        { tipo: 'juego', id: 8, texto: '4 × Entrada' }
    ]);
    assert.deepEqual(lineasParaDescuento({}), []);
});

test('el saldo y los errores del canje', () => {
    assert.equal(textoSaldo({ telefono: '71234567', puntos: 70, nuevo: false }), 'Saldo actual: 70 Dragomonedas');
    assert.match(textoSaldo({ telefono: '61112222', puntos: 0, nuevo: true }), /Número nuevo/);
    assert.equal(
        mensajeDeError({ codigo: 'SALDO_INSUFICIENTE', telefono: '71234567', saldo: 20, message: 'x' }),
        'El número 71234567 tiene 20 Dragomonedas: no alcanza para este canje.'
    );
    assert.equal(
        mensajeDeError({ codigo: 'SALDO_INSUFICIENTE', saldo: 0 }),
        'El número tiene 0 Dragomonedas: no alcanza para este canje.'
    );
    // Los demás 409 muestran el mensaje del servidor
    assert.equal(mensajeDeError({ codigo: 'ITEM_PAGADO', message: 'Esa línea ya se pagó.' }), 'Esa línea ya se pagó.');
    assert.equal(mensajeDeError({}), 'No se pudo aplicar el descuento.');
});

const lista = [
    { id: 1, tipo: 'PORCENTAJE', valor: 10, motivo: 'Cliente frecuente', item: null, descontado: 1.8, canje: null },
    {
        id: 2,
        tipo: 'MONTO',
        valor: 15,
        motivo: 'Canje de Dragomonedas',
        item: { tipo: 'juego', id: 7 },
        descontado: 15,
        canje: { telefono: '71234567', puntos: 30 }
    },
    { id: 3, tipo: 'MONTO', valor: 2, motivo: 'Prueba', item: { tipo: 'producto', id: 7 }, descontado: 2, canje: null }
];

test('cada descuento se muestra con lo que descontó el servidor, su motivo y el número del canje', () => {
    assert.equal(textoDescuento(lista[1]), 'Descuento · Canje de Dragomonedas · 71234567');
    assert.equal(textoDescuento(lista[0]), 'Descuento 10 % · Cliente frecuente');
    assert.equal(textoDescuento({ ...lista[2], motivo: '' }), 'Descuento');
    assert.equal(textoDescontado(lista[1]), '− Bs 15.00');
    assert.equal(
        textoDescuento({ ...lista[1], canje: { telefono: null, puntos: 30 } }),
        'Descuento · Canje de Dragomonedas · número borrado'
    );
});

test('los descuentos se reparten por línea (producto y juego con el mismo id no se mezclan) y generales', () => {
    assert.deepEqual(
        descuentosDeLinea(lista, 'juego', 7).map((d) => d.id),
        [2]
    );
    assert.deepEqual(
        descuentosDeLinea(lista, 'producto', 7).map((d) => d.id),
        [3]
    );
    assert.deepEqual(descuentosDeLinea(lista, 'juego', 99), []);
    assert.deepEqual(
        descuentosGenerales(lista).map((d) => d.id),
        [1]
    );
    assert.deepEqual(descuentosDeLinea(undefined, 'juego', 7), []);
    // En la pantalla de la orden, la entrada y el préstamo son líneas de juegos
    assert.equal(tipoDeItem('producto'), 'producto');
    assert.equal(tipoDeItem('juego'), 'juego');
    assert.equal(tipoDeItem('entrada'), 'juego');
});

test('el nombre de la línea de un descuento, para decir a qué se aplica', () => {
    const cuenta = { productos: [{ id: 7, nombre: 'Cappuccino' }], juegos: [{ id: 7, nombre: 'Catan' }] };
    assert.equal(nombreDeLinea(cuenta, { tipo: 'producto', id: 7 }), 'Cappuccino');
    assert.equal(nombreDeLinea(cuenta, { tipo: 'juego', id: 7 }), 'Catan');
    assert.equal(nombreDeLinea(cuenta, { tipo: 'juego', id: 8 }), 'un ítem');
});
