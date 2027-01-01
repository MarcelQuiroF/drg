import test from 'node:test';
import assert from 'node:assert/strict';
import { initAdminOperaciones, presentarOperaciones } from '../js/modules/adminOperaciones.js';

test('cambiar o vaciar el filtro invalida las respuestas pendientes', async (t) => {
    const campos = {};
    const opciones = [];
    const pendientes = [];
    const globales = {
        document: {
            getElementById(id) {
                return (campos[id] ??= {
                    isConnected: true,
                    addEventListener(tipo, fn) {
                        this[tipo] = fn;
                    },
                    add(opcion) {
                        opciones.push(opcion);
                    }
                });
            }
        },
        Option: class {
            constructor(texto) {
                this.texto = texto;
            }
        },
        localStorage: { getItem: () => 'sesion' },
        fetch: async (url) =>
            url.endsWith('/empleados')
                ? Response.json([{ id: 1, nombre: 'Ana', baja: true }])
                : new Promise((resolve) => pendientes.push(resolve))
    };
    for (const [clave, valor] of Object.entries(globales)) {
        const original = Object.getOwnPropertyDescriptor(globalThis, clave);
        t.after(() => {
            if (original) Object.defineProperty(globalThis, clave, original);
            else delete globalThis[clave];
        });
        Object.defineProperty(globalThis, clave, { configurable: true, value: valor });
    }
    await initAdminOperaciones();
    assert.equal(opciones[0].texto, 'Ana (baja)');
    const empleado = campos['op-empleado'];
    empleado.value = '1';
    const anterior = empleado.input();
    assert.equal(campos['op-estado'].textContent, 'Cargando…');
    campos['op-desde'].value = '2020-01-01';
    const siguiente = campos['op-desde'].input();
    pendientes[1](Response.json({ message: 'Error más reciente' }, { status: 400 }));
    await siguiente;
    pendientes[0](Response.json({ message: 'Error viejo' }, { status: 400 }));
    await anterior;
    assert.equal(campos['op-estado'].textContent, 'Error más reciente');
    const ultimo = empleado.input();
    empleado.value = '';
    await empleado.input();
    pendientes[2](Response.json({ message: 'Error viejo' }, { status: 400 }));
    await ultimo;
    assert.match(campos['op-estado'].textContent, /Elige un empleado/);
    assert.equal(campos['op-resultado'].hidden, true);
});

const totales = { ordenes_abiertas: 1, ordenes_cobradas: 1, cobros: 1, efectivo: 2.35, qr: 0.1, total: 2.45 };
test('separa la apertura del cobro de otra orden y muestra hora boliviana y pago mixto', () => {
    const fecha = '2026-09-03T03:59:00Z';
    const vista = presentarOperaciones({
        totales,
        ordenes: [{ id: 5, mesa: { numero: 3, etiqueta: '<Mesa>' }, abierta_en: fecha, estado: 'PARCIAL', total: 25 }],
        cobros: [
            {
                id: 7,
                orden_id: 4,
                fecha,
                monto: 2.45,
                pagos: [
                    { tipo: 'EFECTIVO', monto: 2.35 },
                    { tipo: 'QR', monto: 0.1 }
                ]
            }
        ]
    });
    assert.deepEqual(vista.ordenes, [['#5', '<Mesa>', '02/09/2026 23:59', 'Pago parcial', 'Bs 25.00']]);
    assert.deepEqual(vista.cobros, [
        ['#7', '#4', 'Sin mesa', '02/09/2026 23:59', 'Bs 2.45', 'Bs 2.35 efectivo + Bs 0.10 QR']
    ]);
    assert.deepEqual(vista.tarjetas, [
        { titulo: 'Abrió', cifra: '1 orden', detalle: '1 sigue abierta' },
        { titulo: 'Registró', cifra: '1 cobro', detalle: 'de 1 orden' },
        { titulo: 'Recibió', cifra: 'Bs 2.45', detalle: 'Bs 2.35 en efectivo · Bs 0.10 por QR' }
    ]);
});

test('un rango vacío muestra cifras en cero y ninguna fila', () => {
    const vista = presentarOperaciones({
        ordenes: [],
        cobros: [],
        totales: Object.fromEntries(Object.keys(totales).map((k) => [k, 0]))
    });
    assert.deepEqual(vista.ordenes, []);
    assert.deepEqual(vista.cobros, []);
    assert.deepEqual(
        vista.tarjetas.map((t) => `${t.cifra} / ${t.detalle}`),
        ['0 órdenes / 0 siguen abiertas', '0 cobros / de 0 órdenes', 'Bs 0.00 / Bs 0.00 en efectivo · Bs 0.00 por QR']
    );
});

test('siguen abiertas cuenta las que abrió y no están cobradas, también con pago parcial', () => {
    const orden = (id, estado) => ({ id, abierta_en: '2026-12-20T23:05:00Z', estado, total: 10 });
    const [abrio] = presentarOperaciones({
        totales: { ...totales, ordenes_abiertas: 5 },
        ordenes: ['ABIERTA', 'ABIERTA', 'PARCIAL', 'COBRADA', 'COBRADA'].map((estado, i) => orden(i + 1, estado)),
        cobros: []
    }).tarjetas;
    assert.deepEqual(abrio, { titulo: 'Abrió', cifra: '5 órdenes', detalle: '3 siguen abiertas' });
});
