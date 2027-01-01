import { textoPrecio } from './tamanos.js';

export function marcarJuegos(seleccion, juegos, marcar) {
    for (const { id } of juegos) {
        if (marcar) seleccion.add(id);
        else seleccion.delete(id);
    }
}

const cantidad = (n) => (n === 1 ? '1 juego' : `${n} juegos`);

export function resumenSeleccion(seleccion, visibles) {
    const marcados = visibles.filter(({ id }) => seleccion.has(id)).length;
    const ocultos = seleccion.size - marcados;
    const resumen = `${cantidad(seleccion.size)} ${seleccion.size === 1 ? 'seleccionado' : 'seleccionados'}`;
    return {
        todos: marcados > 0 && marcados === visibles.length,
        algunos: marcados > 0 && marcados < visibles.length,
        texto: ocultos ? `${resumen} · El filtro oculta ${cantidad(ocultos)}` : resumen
    };
}

export function accionTamano(tamano, total) {
    return tamano ? `Asignar ${tamano.nombre} (${textoPrecio(tamano.precio)}) a ${cantidad(total)}` : 'Asignar tamaño';
}
