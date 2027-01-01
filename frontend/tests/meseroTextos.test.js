// Los textos de entrega del celular del mesero (#523): «Entregar mesa» en la tarjeta y «Entregar · N» en un producto.
// Con un documento de mentira: solo lo que estas dos pantallas tocan.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { crearMesero } from '../pedidos/mesero.js';

const elemento = () => ({
    innerHTML: '',
    open: false,
    hijos: {},
    addEventListener() {},
    querySelector(selector) {
        return (this.hijos[selector] ??= elemento());
    },
    querySelectorAll: () => [],
    contains: () => false,
    replaceChildren() {},
    showModal() {
        this.open = true;
    }
});

function montar(estado) {
    globalThis.document ??= { activeElement: null };
    const raiz = elemento();
    const hoja = elemento();
    const actual = { token: 't' };
    const mesero = crearMesero({
        raiz,
        hoja,
        pestanas: elemento(),
        dialogo: elemento(),
        almacen: {},
        sesion: () => actual,
        hayVersion: () => false,
        avisosCelular: () => 'no-disponible'
    });
    mesero.iniciar(actual);
    Object.assign(actual.mesero, estado);
    mesero.dibujar(actual);
    const texto = ({ innerHTML }) => innerHTML.replace(/\s+/g, ' ');
    return { raiz: () => texto(raiz), hoja: () => texto(hoja) };
}

test('la tarjeta de «Por entregar» dice «Entregar mesa», a la vista y para el lector de pantalla', () => {
    const comanda = {
        id: 1,
        orden_id: 7,
        mesa: { id: 1, numero: 1, nombre: 'Mesa 1' },
        producto: { id: 1, nombre: 'Papas', zona: 'COCINA' },
        pedido_en: new Date().toISOString(),
        pendiente: 0,
        preparando: 0,
        listo: 2,
        entregado: 0
    };
    const vista = montar({ cargada: 'entregar', comandas: [comanda], mesas: [], pisos: [] });
    assert.match(vista.raiz(), /aria-label="Entregar mesa: Mesa 1" *>Entregar mesa<\/button>/);
});

test('la ventana de un producto con unidades listas dice «Entregar · N»', () => {
    const vista = montar({
        lineas: [
            { id: 3, nombre: 'Papas', cantidad: 2, pendiente: 0, preparando: 0, listo: 2, entregado: 0, empezadas: 2 }
        ],
        linea: { id: 3, base: 2, cantidad: 2, confirmando: false, error: '' }
    });
    assert.match(vista.hoja(), /data-accion="entregar-linea" *>Entregar · 2<\/button>/);
});
