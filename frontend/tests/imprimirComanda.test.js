// Imprimir la comanda (js/modules/impresion.js, #575): lo que queda registrado como impreso tiene que salir en papel, y
// lo que responde tarde es de la orden anterior. El servidor de mentira guarda lo impreso de cada orden, y cada prueba
// elige qué pedido falla o se demora.
import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { Elemento, asentar, limpiarPantalla, porId } from './soporte/pantalla.js';

const toques = new WeakMap();
Elemento.prototype.addEventListener = function (evento, accion) {
    if (evento === 'click') toques.set(this, accion);
};

const { cargarImpresionPage } = await import('../js/modules/impresion.js');

let ordenes; // por id: { mesa, lineas, impresiones }
let fallas; // { es: (pedido) => boolean, con: 'SIN_RED' | 'SIN_RESPUESTA' | 'RECHAZO' }
let demoras; // { es: (pedido) => boolean, suelta: Promise }
let papeles; // lo que había en cada ticket al abrir el diálogo de impresión
let enviadas; // los POST de impresión que llegaron al servidor

const linea = (id, nombre, zona) => ({ id, nombre, zona, comentario: null, cantidad: 1, cantidad_impresa: 0 });
const responder = (cuerpo, status = 200) => new Response(JSON.stringify(cuerpo), { status });

const registrar = (ordenId, { clave, zona, lineas }) => {
    const orden = ordenes[ordenId];
    const previa = orden.impresiones.find((i) => i.clave === clave);
    if (previa) return responder({ impresion: previa, repetido: true });
    const elegidas = lineas.map((l) => ({ ...l, fila: orden.lineas.find((f) => f.id === l.linea) }));
    if (elegidas.some((l) => !l.fila || l.fila.cantidad - l.fila.cantidad_impresa < l.cantidad)) {
        return responder({ codigo: 'SUPERA_PENDIENTE' }, 409);
    }
    elegidas.forEach((l) => (l.fila.cantidad_impresa += l.cantidad));
    const impresion = {
        clave,
        zona,
        tipo: 'IMPRESION',
        ocurrio_en: '2027-01-02T12:00:00Z',
        empleado: { id: 1, nombre: 'Caja' },
        lineas: elegidas.map((l) => ({ linea: l.linea, cantidad: l.cantidad, nombre: l.fila.nombre }))
    };
    orden.impresiones.unshift(impresion);
    return responder({ impresion }, 201);
};

function atender({ method, camino, datos }) {
    const ordenId = Number(camino.split('/')[2]);
    const orden = ordenes[ordenId];
    if (method === 'POST') {
        enviadas.push({ ordenId, ...datos });
        return registrar(ordenId, datos);
    }
    if (camino.endsWith('/impresiones')) {
        const lineas = orden.lineas.map((l) => ({ ...l, pendiente: l.cantidad - l.cantidad_impresa }));
        return responder({ lineas, impresiones: orden.impresiones });
    }
    return responder({ id: ordenId, Mesa: { numero: orden.mesa, nombre: `Mesa ${orden.mesa}` } });
}

globalThis.fetch = async (ruta, { method = 'GET', body } = {}) => {
    if (ruta.endsWith('.html')) return new Response('');
    const pedido = { method, camino: ruta.replace('/api/v1', ''), datos: body && JSON.parse(body) };
    const falla = fallas.find((f) => f.es(pedido));
    if (falla) fallas.splice(fallas.indexOf(falla), 1);
    if (falla?.con === 'SIN_RED') throw new TypeError('Failed to fetch');
    if (falla?.con === 'RECHAZO') return responder({ codigo: 'SUPERA_PENDIENTE' }, 409);
    const respuesta = atender(pedido);
    // El servidor lo guardó, pero la respuesta se perdió en el camino
    if (falla?.con === 'SIN_RESPUESTA') throw new TypeError('Failed to fetch');
    const demora = demoras.find((d) => d.es(pedido));
    if (demora) {
        demoras.splice(demoras.indexOf(demora), 1);
        await demora.suelta;
    }
    return respuesta;
};

const demorar = (es) => {
    let soltar;
    demoras.push({ es, suelta: new Promise((resolve) => (soltar = resolve)) });
    return async () => {
        soltar();
        await asentar();
    };
};

const textos = (elemento) => [elemento.textContent, ...elemento.hijos.flatMap(textos)].filter(Boolean);
const ticket = (id) => textos(porId(`lista-${id}`));
globalThis.window.print = () => papeles.push({ cocina: ticket('cocina'), cafeteria: ticket('cafeteria') });

const abrir = async (ordenId) => {
    cargarImpresionPage(ordenId, ordenes[ordenId].mesa);
    await asentar();
};
const tocar = async (id) => {
    toques.get(porId(id))();
    await asentar();
};
const aviso = () => porId('notification-message').textContent;

const POST = (zona) => (p) => p.method === 'POST' && p.datos.zona === zona;

beforeEach(() => {
    limpiarPantalla();
    ordenes = {
        10: { mesa: 1, lineas: [linea(1, 'Sopa', 'COCINA'), linea(2, 'Café', 'CAFETERIA')], impresiones: [] },
        20: { mesa: 2, lineas: [linea(3, 'Pizza', 'COCINA')], impresiones: [] }
    };
    [fallas, demoras, papeles, enviadas] = [[], [], [], []];
});

test('si cafetería ya se imprimió en otro equipo, cocina sale igual y se avisa', async () => {
    await abrir(10);
    ordenes[10].lineas[1].cantidad_impresa = 1;

    await tocar('btn-print-todo');

    assert.equal(papeles.length, 1);
    assert.ok(papeles[0].cocina.includes('Sopa'));
    assert.ok(!papeles[0].cafeteria.includes('Café'));
    assert.match(aviso(), /^Cocina sí salió\. Cafetería no salió/);
});

test('si cocina se rechaza, cafetería se intenta igual', async () => {
    await abrir(10);
    fallas.push({ es: POST('COCINA'), con: 'RECHAZO' });

    await tocar('btn-print-todo');

    assert.equal(papeles.length, 1);
    assert.ok(papeles[0].cafeteria.includes('Café'));
    assert.match(aviso(), /Cocina no salió/);
});

for (const con of ['SIN_RED', 'SIN_RESPUESTA']) {
    test(`con cafetería ${con}, cocina sale una sola vez y el reintento usa la misma clave`, async () => {
        await abrir(10);
        fallas.push({ es: POST('CAFETERIA'), con });

        await tocar('btn-print-todo');

        assert.equal(papeles.length, 1);
        assert.ok(papeles[0].cocina.includes('Sopa'));
        assert.match(aviso(), /Cafetería no salió/);
        const primera = ordenes[10].impresiones.find((i) => i.zona === 'CAFETERIA')?.clave;

        await tocar('btn-print-todo');

        assert.equal(papeles.length, 2);
        assert.ok(papeles[1].cafeteria.includes('Café'));
        assert.ok(!papeles[1].cocina.includes('Sopa'));
        assert.equal(ordenes[10].impresiones.filter((i) => i.zona === 'CAFETERIA').length, 1);
        if (primera) assert.equal(enviadas.at(-1).clave, primera);
    });
}

test('lo que responde tarde de otra mesa no cambia la comanda de la que está en pantalla', async () => {
    const soltar = demorar((p) => p.camino === '/ordenes/10/impresiones');
    await abrir(10);
    await abrir(20);

    await soltar();
    await tocar('btn-print-cocina');

    assert.deepEqual(papeles[0].cocina, ['1 x', 'Pizza']);
});

test('lo mismo con el nombre de la mesa que va en el papel', async () => {
    const soltar = demorar((p) => p.camino === '/ordenes/10');
    await abrir(10);
    await abrir(20);

    await soltar();

    assert.equal(globalThis.document.querySelector('.lbl-mesa-pantalla').textContent, 'Mesa 2');
});

test('si se cambia de mesa mientras se registra, no se imprime en la otra pantalla y se dice qué mesa fue', async () => {
    await abrir(10);
    const soltar = demorar(POST('COCINA'));
    await tocar('btn-print-todo');

    await abrir(20);
    await soltar();

    assert.equal(papeles.length, 0);
    assert.equal(enviadas.length, 1); // cafetería no se registra sin papel
    assert.match(aviso(), /Mesa 1.*Desmarcar/);
});
