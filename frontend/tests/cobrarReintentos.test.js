// La ventana de cobro (js/modules/cobrar.js) cuando se corta internet (#282, #436): reintentar no cobra dos veces.
// Con un documento de mentira: solo lo que la ventana toca.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';

class Elemento {
    constructor() {
        this.dataset = {};
        this.atributos = {};
        this.hidden = this.disabled = this.open = false;
        this.value = this.textContent = this.className = '';
        this.classList = { add() {}, remove() {}, toggle() {} };
    }
    append() {}
    appendChild() {}
    replaceChildren() {}
    add() {}
    focus() {}
    setAttribute(nombre, valor) {
        this.atributos[nombre] = valor;
    }
    removeAttribute(nombre) {
        delete this.atributos[nombre];
    }
    showModal() {
        this.open = true;
    }
    close() {
        this.open = false;
    }
}

const guardado = { token_drg: 'token', usuario_rol: 'CAJERO' };
let elementos;
globalThis.localStorage = { getItem: (clave) => guardado[clave] ?? null };
globalThis.window = { location: {}, dispatchEvent() {} };
globalThis.document = {
    getElementById: (id) => elementos.get(id) ?? elementos.set(id, new Elemento()).get(id),
    createElement: () => new Elemento(),
    querySelector: () => null,
    querySelectorAll: () => []
};
const { abrirModalCobro } = await import('../js/modules/cobrar.js');

const cuenta = (extra = {}) => ({
    total: 104.4,
    pagado: 0,
    falta: 104.4,
    tolerancia: 0.5,
    productos: [],
    juegos: [],
    lista_descuentos: [],
    cobros: [],
    estado: 'ABIERTA',
    dragomonedas: { permitidas: false, valor_bs: 20 },
    ...extra
});
const respuesta = (cuerpo, status = 200) => new Response(JSON.stringify(cuerpo), { status });
const parcial = () =>
    respuesta({ message: 'Cobro registrado.', cobro: { id: 1 }, cuenta: cuenta({ estado: 'PARCIAL' }) });

// `turnos`: qué responde el servidor a cada petición, en orden. Un Error es una petición sin respuesta.
let enviados;
function servidor(...turnos) {
    enviados = [];
    globalThis.fetch = async (ruta, { method = 'GET', body } = {}) => {
        if (method === 'POST') enviados.push(JSON.parse(body));
        const turno = turnos.shift();
        assert.ok(turno, `petición de más: ${method} ${ruta}`);
        if (turno instanceof Error) throw turno;
        return turno;
    };
}
const boton = () => globalThis.document.getElementById('btn-confirm-payment');
const mensaje = () => globalThis.document.getElementById('payment-error-msg').textContent;
const sinRed = () => new TypeError('Failed to fetch');

beforeEach(() => {
    elementos = new Map();
});

test('al abrir, el cobro que se manda es todo lo que falta en efectivo, con su clave', async () => {
    servidor(respuesta(cuenta()), respuesta({ message: 'Listo.', cobro: null, cuenta: cuenta({ estado: 'COBRADA' }) }));
    let cobrada = '';
    await abrirModalCobro(7, { mesa: 'Mesa 1 (Ventana)', alCobrar: (texto) => (cobrada = texto) });
    assert.equal(globalThis.document.getElementById('cobro-titulo').textContent, 'Cobrar · Mesa 1 (Ventana)');
    assert.equal(boton().textContent, 'Cobrar Bs 104.40 en efectivo');
    await boton().onclick();
    const [{ clave, ...resto }] = enviados;
    assert.match(clave, /^[0-9a-f-]{36}$/);
    assert.deepEqual(resto, { pagos: [{ tipo: 'EFECTIVO', monto: '104.40' }] });
    assert.equal(cobrada, 'Listo.');
    assert.equal(globalThis.document.getElementById('payment-modal').open, false);
});

test('muestra cuánto falta, cuánto se pagó y el efectivo que se registra, sin el vuelto (#519)', async () => {
    servidor(respuesta(cuenta({ pagado: 50, falta: 54.4 })));
    await abrirModalCobro(7);
    const texto = (id) => globalThis.document.getElementById(id).textContent;
    assert.equal(texto('cobro-falta'), 'Bs 54.40');
    assert.equal(texto('cobro-pagado'), 'Bs 50.00');
    assert.equal(texto('cobro-efectivo-registrar'), 'Bs 54.40');
    const efectivo = globalThis.document.getElementById('input-pago-efectivo');
    efectivo.value = '100';
    efectivo.oninput();
    assert.equal(texto('cobro-efectivo-registrar'), 'Bs 54.40');
    assert.equal(texto('payment-change-display'), 'Bs 45.60');
});

test('si la respuesta no llega o llega cortada, el reintento manda el mismo cobro con la misma clave', async () => {
    const cortada = new Response('{"message":"Cobro regis', { status: 201 });
    servidor(respuesta(cuenta()), sinRed(), cortada, parcial(), respuesta(cuenta()));
    await abrirModalCobro(7);
    await boton().onclick();
    assert.match(mensaje(), /conexión/);
    assert.equal(boton().disabled, false);
    await boton().onclick();
    assert.match(mensaje(), /conexión/);
    await boton().onclick();
    assert.equal(enviados.length, 3);
    assert.deepEqual(enviados[1], enviados[0]);
    assert.deepEqual(enviados[2], enviados[0]);
});

test('si el cobro se registró pero la cuenta no se puede leer, el botón queda apagado', async () => {
    servidor(respuesta(cuenta()), parcial(), sinRed());
    await abrirModalCobro(7);
    await boton().onclick();
    assert.match(mensaje(), /^Cobro registrado\. No se pudo leer la cuenta/);
    assert.equal(boton().disabled, true);
    await boton().onclick(); // ni aunque llegue otro clic
    assert.equal(enviados.length, 1);
});

test('dos clics seguidos mandan un solo cobro, y la ventana no se cierra mientras viaja', async () => {
    let responder;
    servidor(respuesta(cuenta()), new Promise((r) => (responder = r)), respuesta(cuenta()));
    await abrirModalCobro(7);
    const primero = boton().onclick();
    await boton().onclick();
    const dialogo = globalThis.document.getElementById('payment-modal');
    let frenado = false;
    dialogo.oncancel({ target: dialogo, preventDefault: () => (frenado = true) });
    assert.equal(frenado, true);
    dialogo.onclick({ target: { closest: () => true } }); // la ×
    assert.equal(dialogo.open, true);
    responder(parcial());
    await primero;
    assert.equal(enviados.length, 1);
});

test('el motivo de un rechazo se sigue viendo después de recargar la cuenta', async () => {
    servidor(
        respuesta(cuenta()),
        respuesta({ message: 'El pago supera lo que falta.', codigo: 'PAGO_SUPERA' }, 409),
        respuesta(cuenta({ falta: 20, pagado: 84.4 }))
    );
    await abrirModalCobro(7);
    await boton().onclick();
    assert.equal(mensaje(), 'El pago supera lo que falta.');
    assert.equal(boton().textContent, 'Cobrar Bs 20.00 en efectivo');
});
