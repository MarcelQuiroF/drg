'use strict';

// Limitador en memoria (#170): ventana fija, claves HMAC y memoria acotada. Con un reloj propio, sin
// esperar un minuto de verdad.
const { crearLimitador } = require('../../src/utils/limiteDeIntentos');

function conReloj(opciones) {
    const reloj = { t: 1000000 };
    const limitador = crearLimitador({ ...opciones, ahora: () => reloj.t });
    return { reloj, limitador };
}

test('deja pasar hasta el máximo y rechaza el siguiente, con el tiempo que falta', () => {
    const { reloj, limitador } = conReloj({ maximo: 3, ventanaMs: 60000 });
    for (let i = 0; i < 3; i++) expect(limitador.registrar('a').permitido).toBe(true);
    reloj.t += 20000;
    const cuarto = limitador.registrar('a');
    expect(cuarto.permitido).toBe(false);
    expect(cuarto.reintentarEnSegundos).toBe(40);
});

test('cada clave tiene su cuenta: partes distintas no se mezclan', () => {
    const { limitador } = conReloj({ maximo: 1, ventanaMs: 60000 });
    expect(limitador.registrar('1.1.1.1', '71234567').permitido).toBe(true);
    expect(limitador.registrar('1.1.1.1', '71234567').permitido).toBe(false);
    expect(limitador.registrar('1.1.1.1', '61112222').permitido).toBe(true);
    expect(limitador.registrar('2.2.2.2', '71234567').permitido).toBe(true);
    // 'ab' + 'c' no es lo mismo que 'a' + 'bc'
    expect(limitador.registrar('ab', 'c').permitido).toBe(true);
    expect(limitador.registrar('a', 'bc').permitido).toBe(true);
});

test('al vencer la ventana, la cuenta empieza de nuevo', () => {
    const { reloj, limitador } = conReloj({ maximo: 1, ventanaMs: 60000 });
    expect(limitador.registrar('a').permitido).toBe(true);
    expect(limitador.registrar('a').permitido).toBe(false);
    reloj.t += 60000;
    expect(limitador.registrar('a').permitido).toBe(true);
});

test('la memoria tiene tope: con más claves que maxClaves se descartan las más viejas', () => {
    const { reloj, limitador } = conReloj({ maximo: 5, ventanaMs: 60000, maxClaves: 100 });
    for (let i = 0; i < 1000; i++) {
        reloj.t += 1;
        limitador.registrar(`ip-${i}`);
    }
    expect(limitador.tamano()).toBeLessThanOrEqual(100);
});

test('las ventanas vencidas se barren solas', () => {
    const { reloj, limitador } = conReloj({ maximo: 5, ventanaMs: 1000 });
    for (let i = 0; i < 50; i++) limitador.registrar(`ip-${i}`);
    reloj.t += 120000;
    limitador.registrar('otra');
    expect(limitador.tamano()).toBe(1);
});

test('no guarda la IP ni el número en claro', () => {
    const { limitador } = conReloj({ maximo: 5, ventanaMs: 60000 });
    limitador.registrar('203.0.113.7', '71234567');
    const volcado = require('util').inspect(limitador, { showHidden: true, depth: 6 });
    expect(volcado).not.toContain('203.0.113.7');
    expect(volcado).not.toContain('71234567');
});

test('rechaza una configuración inválida', () => {
    expect(() => crearLimitador({ maximo: 0, ventanaMs: 1000 })).toThrow();
    expect(() => crearLimitador({ maximo: 1, ventanaMs: 0 })).toThrow();
});
