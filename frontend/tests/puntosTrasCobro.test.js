// La franja de «Dar Dragomonedas» (#438): el vuelto, la mesa libre y el máximo. Con un documento de mentira.
import assert from 'node:assert/strict';
import { test } from 'node:test';

class Elemento {
    constructor() {
        this.hijos = new Map();
        this.children = [];
        this.hidden = false;
        this.textContent = this.value = '';
    }
    querySelector(selector) {
        return this.hijos.get(selector) ?? this.hijos.set(selector, new Elemento()).get(selector);
    }
    cloneNode() {
        return new Elemento();
    }
    append(hijo) {
        this.children.push(hijo);
    }
    addEventListener() {}
    setAttribute() {}
    focus() {}
    showModal() {}
}

let abierta;
globalThis.localStorage = { getItem: () => null };
globalThis.window = { location: {}, dispatchEvent() {} };
globalThis.document = {
    getElementById: () => ({ content: { firstElementChild: new Elemento() } }),
    body: { append: (dialogo) => (abierta = dialogo) }
};
const { abrirPuntosTrasCobro } = await import('../js/modules/puntosTrasCobro.js');

const abrir = (datos) => {
    abrirPuntosTrasCobro(1, { vuelto: 0, mesaLibre: true, maxPorNumero: 5, ...datos });
    return abierta;
};

test('con vuelto, se muestra el monto; sin vuelto, la línea no sale', () => {
    const conVuelto = abrir({ vuelto: 4560 }).querySelector('[data-vuelto]');
    assert.equal(conVuelto.hidden, false);
    assert.equal(conVuelto.querySelector('strong').textContent, 'Bs 45.60');
    assert.equal(abrir({ vuelto: 0 }).querySelector('[data-vuelto]').hidden, true);
});

test('tras un cobro parcial no dice que la mesa quedó libre', () => {
    assert.equal(abrir({ mesaLibre: true }).querySelector('[data-mesa-libre]').hidden, false);
    assert.equal(abrir({ mesaLibre: false }).querySelector('[data-mesa-libre]').hidden, true);
});

test('el máximo es el de la configuración, y con un solo número no sale «Quitar»', () => {
    const dialogo = abrir({ maxPorNumero: 3 });
    assert.equal(dialogo.querySelector('.puntos-maximo').textContent, 'Máximo 3 por número.');
    const filas = dialogo.querySelector('form').querySelector('.puntos-filas');
    assert.equal(filas.children.length, 1);
    assert.equal(filas.children[0].querySelector('button').hidden, true);
});
