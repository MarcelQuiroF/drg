// Lo que dicen la franja de la caja y el modo sin internet (#453)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { agregarProducto, cobrar, cuentaDe, descontar, ordenDeMesa, proyectar } from '../js/colaCaja.js';
import { resumenDeCuenta } from '../js/cuentaOrden.js';
import {
    cuentaParaMostrar,
    quitarResueltas,
    sumarPorRevisar,
    textoCambios,
    textoDatos,
    textoEntrada,
    textoFaltaImprimir,
    textoImpresas,
    textoPorRevisar,
    textoQuitarImpreso,
    textosCobrado
} from '../js/textosCaja.js';

const conflicto = (orden) => ({ orden, estado: 'CONFLICTO', codigo: 'MESA_OCUPADA' });
const aplicada = (orden) => ({ orden, estado: 'APLICADA' });

test('la hora de los datos es la de Bolivia, y lleva la fecha si no son de hoy', () => {
    const datos = '2026-12-31T21:32:00Z';
    assert.equal(textoDatos(datos, new Date('2026-12-31T23:00:00Z')), 'Datos de las 17:32');
    // Las 23:30 en Bolivia: en UTC ya es otro día, pero los datos siguen siendo de hoy
    assert.equal(textoDatos(datos, new Date('2027-01-01T03:30:00Z')), 'Datos de las 17:32');
    assert.equal(textoDatos(datos, new Date('2027-01-01T13:00:00Z')), 'Datos del 31/12/2026 17:32');
});

test('los cambios sin subir se cuentan en singular y en plural', () => {
    assert.equal(textoCambios(0), '');
    assert.equal(textoCambios(1), '1 cambio sin subir');
    assert.equal(textoCambios(3), '3 cambios sin subir');
});

test('la franja cuenta órdenes: tres operaciones de la misma mesa son una orden por revisar', () => {
    const guardado = sumarPorRevisar(null, [conflicto('a'), conflicto('a'), conflicto('a'), aplicada('b')]);
    assert.equal(textoPorRevisar(guardado), '1 orden por revisar: avisa al administrador (Órdenes sin internet)');
    // La misma orden en otra subida no suma; otra orden, sí
    assert.match(textoPorRevisar(sumarPorRevisar(guardado, [conflicto('a')])), /^1 orden por revisar/);
    assert.match(textoPorRevisar(sumarPorRevisar(guardado, [conflicto(40)])), /^2 órdenes por revisar/);
});

test('una subida sin conflictos no toca lo que falta revisar', () => {
    assert.equal(sumarPorRevisar(null, [aplicada('a')]), null);
    assert.equal(sumarPorRevisar('["a"]', []), null);
    assert.equal(textoPorRevisar(null), '');
    assert.equal(textoPorRevisar('no es JSON'), '');
});

test('una caja que ya tenía la cantidad de operaciones guardada no pierde el aviso', () => {
    // Antes de #453 se guardaba un número, y no se sabe de cuántas órdenes era
    assert.equal(textoPorRevisar('3'), 'Hay órdenes por revisar: avisa al administrador (Órdenes sin internet)');
    assert.equal(textoPorRevisar('0'), '');
    assert.match(textoPorRevisar(sumarPorRevisar('3', [conflicto('a')])), /^Hay órdenes por revisar/);
});

test('la orden: entrada, lo que ya salió y lo que falta imprimir', () => {
    assert.equal(textoEntrada(1), 'Entrada · 1 persona');
    assert.equal(textoEntrada(3), 'Entrada · 3 personas');
    assert.equal(textoImpresas({ zona: 'COCINA', impresa: 0, cantidad: 2 }), '');
    assert.equal(textoImpresas({ zona: 'COCINA', impresa: 1, cantidad: 2 }), 'Ya salió 1 de 2');
    // Se imprimieron 2 y después se quitó una
    assert.equal(textoImpresas({ zona: 'CAFETERIA', impresa: 2, cantidad: 1 }), 'Ya salió 1 de 1');
    assert.equal(textoImpresas({ impresa: 1, cantidad: 1 }), ''); // un juego no se imprime
    assert.match(textoFaltaImprimir(1), /^Falta imprimir 1 producto\./);
    assert.match(textoFaltaImprimir(2), /^Falta imprimir 2 productos\./);
    assert.deepEqual(textoQuitarImpreso('Capuchino', 'Cafetería'), {
        titulo: 'Quitar 1 Capuchino',
        texto: 'Ya se imprimió. ¿Confirmaste con cafetería que no lo empezó?'
    });
});

test('116.00 con 10 %: falta 104.40; con 110.00 en efectivo, el vuelto es 5.60 y se registran 104.40', () => {
    const foto = {
        productos: [{ id: 10, nombre: 'Combo', zona: 'COCINA', precio: '116.00', estado: true }],
        juegos: [],
        mesas: [{ id: 1, nombre: 'Mesa 1', estado: 0 }],
        ordenes: [],
        configuracion: { modo_cobro_juegos: 'TAMANO', precio_entrada: '10.00' }
    };
    let n = 0;
    const nuevoId = () => `uuid-${++n}`;
    const cola = agregarProducto(foto, [], { mesaId: 1, productoId: 10, cantidad: 1 }, nuevoId);
    const ordenes = () => proyectar(foto, cola);
    cola.push(...descontar(ordenes(), { mesaId: 1, tipo: 'P', valor: '10', motivo: 'Cumpleaños' }, nuevoId));

    const cuenta = cuentaDe(ordenDeMesa(ordenes(), 1));
    const paraMostrar = cuentaParaMostrar(cuenta);
    assert.deepEqual(
        [paraMostrar.subtotal, paraMostrar.total, paraMostrar.pagado, paraMostrar.falta],
        [116, 104.4, 0, 104.4]
    );
    assert.match(JSON.stringify(resumenDeCuenta(paraMostrar)), /11\.60/);

    const recibido = 11000;
    const pagos = [{ tipo: 'EFECTIVO', monto: '104.40' }];
    const [op] = cobrar(ordenes(), { mesaId: 1, pagos, falta: cuenta.falta }, nuevoId);
    assert.equal(op.datos.cierra, true);
    assert.deepEqual(op.datos.pagos, [{ tipo: 'EFECTIVO', monto: '104.40' }]);
    assert.deepEqual(textosCobrado({ cobrado: 10440, vuelto: recibido - cuenta.falta, falta: null }), {
        vuelto: 'Vuelto Bs 5.60',
        cobrado: 'Cobrado Bs 104.40. La mesa quedó libre.',
        dragomonedas: 'Si el cliente quiere sus Dragomonedas, anota su número en papel.'
    });
});

test('después de cobrar una parte dice cuánto falta, y cerrar sin pago no habla de Dragomonedas', () => {
    assert.deepEqual(textosCobrado({ cobrado: 4000, vuelto: 0, falta: 6440 }), {
        vuelto: '',
        cobrado: 'Cobrado Bs 40.00. Falta Bs 64.40.',
        dragomonedas: 'Si el cliente quiere sus Dragomonedas, anota su número en papel.'
    });
    assert.deepEqual(textosCobrado({ cobrado: 0, vuelto: 0, falta: null }), {
        vuelto: '',
        cobrado: 'Cuenta cerrada. La mesa quedó libre.',
        dragomonedas: ''
    });
});

test('el modo sin internet no usa las ventanas del navegador', () => {
    for (const archivo of ['caja.js', 'colaCaja.js', 'modules/sinInternet.js']) {
        const codigo = readFileSync(new URL(`../js/${archivo}`, import.meta.url), 'utf8');
        assert.doesNotMatch(codigo, /\b(?:confirm|alert|prompt)\(/, archivo);
    }
});

test('lo que el administrador ya resolvió deja de avisarse (#552)', () => {
    const guardado = sumarPorRevisar(null, [conflicto('a'), conflicto('b')]);
    assert.match(textoPorRevisar(quitarResueltas(guardado, ['b', 'de-otra-caja'])), /^1 orden por revisar/);
    assert.equal(quitarResueltas(guardado, []), null);
    // Una foto sin el dato (servidor anterior) no borra el aviso
    assert.equal(quitarResueltas(guardado, undefined), guardado);
    // Lo guardado sin detalle (#453) se va cuando no queda ningún conflicto
    assert.match(textoPorRevisar(quitarResueltas('3', ['x'])), /^Hay órdenes por revisar/);
    assert.equal(quitarResueltas('3', []), null);
});
