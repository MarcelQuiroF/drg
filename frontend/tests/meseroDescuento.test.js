// La ventana de descuento del celular (pedidos/mesero.js) cuando se corta internet (#437): reintentar no descuenta dos
// veces. Con un documento de mentira: solo lo que la ventana toca.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crearMesero } from '../pedidos/mesero.js';
import { FORMA_INICIAL } from '../js/valorDescuento.js';

class Elemento {
    constructor() {
        this.dataset = {};
        this.oyentes = {};
        this.hijos = {};
        this.atributos = {};
        this.disabled = this.hidden = this.open = false;
        this.value = this.textContent = '';
        this.classList = { toggle() {} };
    }
    addEventListener(tipo, oyente) {
        (this.oyentes[tipo] ??= []).push(oyente);
    }
    emitir(tipo, evento = {}) {
        return Promise.all((this.oyentes[tipo] ?? []).map((o) => o({ preventDefault() {}, target: this, ...evento })));
    }
    querySelector(selector) {
        return (this.hijos[selector] ??= new Elemento());
    }
    querySelectorAll() {
        return [];
    }
    setAttribute(nombre, valor) {
        this.atributos[nombre] = valor;
    }
    removeAttribute(nombre) {
        delete this.atributos[nombre];
    }
    getAttribute(nombre) {
        return this.atributos[nombre] ?? null;
    }
    showModal() {
        this.open = true;
    }
    close() {
        this.open = false;
    }
}

// `turnos`: qué responde el servidor a cada pedido, en orden. Un Error es un rechazo o un corte.
function montar(...turnos) {
    const dialogo = new Elemento();
    const form = dialogo.querySelector('form');
    const campos = { tipo: new Elemento(), valor: new Elemento(), motivo: new Elemento() };
    const botones = [form.querySelector('[data-cancelar]'), form.querySelector('[data-aplicar]')];
    form.elements = Object.assign([...Object.values(campos), ...botones], campos);
    form.reset = () => Object.values(campos).forEach((campo) => (campo.value = ''));
    const raiz = new Elemento();
    const actual = { token: 't' };
    const enviados = [];
    const mesero = crearMesero({
        raiz,
        pestanas: new Elemento(),
        dialogo,
        hoja: new Elemento(),
        almacen: {},
        sesion: () => actual,
        pausar() {},
        reanudar() {},
        avisar() {},
        async pedirApi(ruta, { datos }) {
            enviados.push({ ruta, ...datos });
            const turno = turnos.shift();
            if (turno instanceof Error) throw turno;
            return turno;
        }
    });
    mesero.iniciar(actual);
    Object.assign(actual.mesero, {
        orden: { id: 7 },
        mesaId: 1,
        mesas: [{ id: 1, numero: 1, nombre: 'Mesa 1 (Ventana)' }]
    });

    const abrir = new Elemento();
    abrir.dataset.accion = 'descuento';
    return {
        dialogo,
        campos,
        enviados,
        actual,
        boton: form.querySelector('[data-aplicar]'),
        cancelar: form.querySelector('[data-cancelar]'),
        error: () => dialogo.querySelector('[data-error]').textContent,
        abrir: () => raiz.emitir('click', { target: { closest: () => abrir } }),
        async escribir(cambios) {
            for (const [nombre, valor] of Object.entries(cambios)) {
                campos[nombre].value = valor;
                await form.emitir('input', { target: { name: nombre, value: valor } });
            }
        },
        aplicar: () => form.emitir('submit')
    };
}
const corte = () => Object.assign(new Error('Sin conexión'), { sinConexion: true });
const rechazo = (codigo) => Object.assign(new Error('No se pudo.'), { estado: 409, codigo });

test('la ventana del celular dice la mesa, empieza como la caja y borra el número al cambiar de forma', async () => {
    const v = montar();
    await v.abrir();
    assert.equal(v.dialogo.querySelector('h2').textContent, 'Descuento · Mesa 1');
    assert.equal(v.campos.tipo.value, FORMA_INICIAL);
    assert.equal(v.boton.disabled, true);
    await v.escribir({ tipo: 'P', valor: '10', motivo: 'Cliente frecuente' });
    assert.equal(v.boton.textContent, 'Aplicar 10 %');
    await v.escribir({ tipo: 'M' });
    assert.equal(v.campos.valor.value, '');
    assert.equal(v.boton.disabled, true);
});

test('si la respuesta se pierde, el reintento manda lo mismo con la misma clave; otra apertura usa otra', async () => {
    const v = montar(corte(), {}, {});
    await v.abrir();
    await v.escribir({ tipo: 'P', valor: '10', motivo: 'Cliente frecuente' });
    await v.aplicar();
    assert.equal(v.error(), 'Sin conexión');
    assert.equal(v.boton.disabled, false);
    // La pantalla se actualizó y la mesa tiene otra orden: el reintento sigue siendo de la que se abrió
    v.actual.mesero.orden = { id: 8 };
    await v.aplicar();
    assert.equal(v.dialogo.open, false);
    assert.match(v.enviados[0].clave, /^[0-9a-f-]{36}$/);
    assert.equal(v.enviados[0].ruta, '/ordenes/7/descuento');
    assert.deepEqual(v.enviados[1], v.enviados[0]);

    await v.abrir();
    await v.escribir({ tipo: 'P', valor: '10', motivo: 'Cliente frecuente' });
    await v.aplicar();
    assert.notEqual(v.enviados[2].clave, v.enviados[0].clave);
});

test('si un intento anterior ya quedó guardado, no deja mandar otro con esa ventana', async () => {
    const v = montar(rechazo('CLAVE_USADA'));
    await v.abrir();
    await v.escribir({ tipo: 'P', valor: '5', motivo: 'Cliente frecuente' });
    await v.aplicar();
    assert.match(v.error(), /ya guardó un descuento/);
    assert.deepEqual([v.campos.valor.disabled, v.boton.disabled, v.cancelar.disabled], [true, true, false]);
    await v.aplicar();
    assert.equal(v.enviados.length, 1);
    await v.abrir();
    assert.equal(v.campos.valor.disabled, false);
});

test('el aviso de que la cuenta queda en 0 se confirma con otro toque, y cambiar un dato vuelve a avisar', async () => {
    const v = montar(rechazo('DESCUENTO_SUPERA_TOTAL'), rechazo('DESCUENTO_SUPERA_TOTAL'), {});
    await v.abrir();
    await v.escribir({ tipo: 'M', valor: '500', motivo: 'Invitación' });
    await v.aplicar();
    assert.equal(v.boton.textContent, 'Aplicar igual');
    await v.escribir({ valor: '501' });
    assert.equal(v.boton.textContent, 'Aplicar Bs 501.00');
    await v.aplicar();
    await v.aplicar();
    assert.deepEqual(
        v.enviados.map(({ monto, confirmar }) => [monto, confirmar]),
        [
            [500, undefined],
            [501, undefined],
            [501, true]
        ]
    );
});
