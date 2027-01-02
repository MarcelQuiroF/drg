// Lo que dicen la franja de la caja (caja.js) y las pantallas del modo sin internet (sinInternet.js) (#453). Sin DOM,
// para probarlo con node --test. Los montos salen de cuentaDe (colaCaja.js), el mismo cálculo del servidor.
import { textoSalidas } from './comanda.js';
import { aBs, textoBs } from './compartido/dinero.js';
import { fechaLocalISO, horaLocal, textoFechaHora } from './utils.js';

const contar = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

/** "Datos de las 17:32". Si no son de hoy, con la fecha: a la mañana siguiente la hora sola engaña. */
export const textoDatos = (instante, ahora = new Date()) =>
    fechaLocalISO(instante) === fechaLocalISO(ahora)
        ? `Datos de las ${horaLocal(instante)}`
        : `Datos del ${textoFechaHora(instante)}`;

/** "3 cambios sin subir"; '' si ya subió todo */
export const textoCambios = (n) => (n > 0 ? `${contar(n, 'cambio', 'cambios')} sin subir` : '');

// ---------------------------------------------------------------------------------------------
// Las órdenes que quedaron en conflicto, hasta que alguien toca "Entendido". Se guardan las órdenes y no cuántas
// operaciones fueron: tres operaciones de la misma mesa son una orden por revisar.
// ---------------------------------------------------------------------------------------------

// Antes de #453 se guardaba la cantidad de operaciones: no se sabe de cuántas órdenes eran
const SIN_DETALLE = '?';

function leerPorRevisar(guardado) {
    let leido = null;
    try {
        leido = JSON.parse(guardado);
    } catch {
        // Lo escribió otra cosa: es como si no hubiera nada
    }
    if (Array.isArray(leido)) return leido;
    return leido > 0 ? [SIN_DETALLE] : [];
}

/**
 * Suma las órdenes en conflicto de una subida a las que ya había.
 * @param {string|null} guardado    lo que hay en localStorage
 * @param {object[]} operaciones    las de la respuesta de POST /sin-conexion/lotes
 * @returns {string|null} lo que hay que guardar, o null si no hubo conflictos
 */
export function sumarPorRevisar(guardado, operaciones) {
    const nuevas = operaciones.filter((op) => op.estado === 'CONFLICTO').map((op) => String(op.orden));
    if (nuevas.length === 0) return null;
    return JSON.stringify([...new Set([...leerPorRevisar(guardado), ...nuevas])]);
}

/**
 * Saca del aviso las órdenes que el administrador ya resolvió (#552).
 * @param {string|null} guardado    lo que hay en localStorage
 * @param {string[]} [enConflicto]  las de la foto: las que siguen en conflicto. Sin el dato, no se toca nada
 * @returns {string|null} lo que queda guardado, o null si ya no hay ninguna
 */
export function quitarResueltas(guardado, enConflicto) {
    if (!Array.isArray(enConflicto)) return guardado;
    const siguen = new Set(enConflicto.map(String));
    // De las guardadas sin detalle no se sabe cuáles eran: se quedan mientras haya algún conflicto
    const quedan = leerPorRevisar(guardado).filter((orden) =>
        orden === SIN_DETALLE ? siguen.size > 0 : siguen.has(orden)
    );
    return quedan.length > 0 ? JSON.stringify(quedan) : null;
}

/** "1 orden por revisar: avisa al administrador (Órdenes sin internet)"; '' si no hay ninguna */
export function textoPorRevisar(guardado) {
    const ordenes = leerPorRevisar(guardado);
    if (ordenes.length === 0) return '';
    const cuantas = ordenes.includes(SIN_DETALLE) ? 'Hay órdenes' : contar(ordenes.length, 'orden', 'órdenes');
    return `${cuantas} por revisar: avisa al administrador (Órdenes sin internet)`;
}

// ---------------------------------------------------------------------------------------------
// La orden y su cobro
// ---------------------------------------------------------------------------------------------

/** "Entrada · 3 personas" */
export const textoEntrada = (personas) => `Entrada · ${contar(personas, 'persona', 'personas')}`;

/** "Ya salió 1 de 2": lo impreso de una línea. '' si no se imprimió nada (o es un juego, que no se imprime). */
export const textoImpresas = ({ zona, impresa, cantidad }) =>
    zona && impresa > 0 ? `${textoSalidas(Math.min(impresa, cantidad))} de ${cantidad}` : '';

export const textoFaltaImprimir = (n) =>
    `Falta imprimir ${contar(n, 'producto', 'productos')}. Al terminar de cobrar, esta orden ya no se ve aquí.`;

/** La pregunta antes de quitar algo que ya salió en una comanda. `area`: Cocina o Cafetería. */
export const textoQuitarImpreso = (nombre, area) => ({
    titulo: `Quitar 1 ${nombre}`,
    texto: `Ya se imprimió. ¿Confirmaste con ${area.toLowerCase()} que no lo empezó?`
});

/**
 * La cuenta de cuentaDe (centavos) con la forma de GET /ordenes/:id/cuenta (Bs), para mostrarla con las mismas
 * funciones que la caja con internet (cuentaOrden.js, ventanaCobro.js). Solo para la pantalla: lo que se registra
 * sigue saliendo de los centavos.
 */
export const cuentaParaMostrar = ({ subtotal, total, pagado, falta, descuentos }) => ({
    subtotal: aBs(subtotal),
    total: aBs(total),
    pagado: aBs(pagado),
    falta: aBs(falta),
    lista_descuentos: descuentos.map((d, i) => ({
        id: d.ref,
        tipo: d.porcentaje > 0 ? 'PORCENTAJE' : 'MONTO',
        valor: d.porcentaje,
        descontado: aBs(d.descontado),
        motivo: d.motivo,
        item: d.item ? { tipo: 'producto', id: i } : null
    })),
    // Solo para nombrar a qué se aplica cada descuento: cuentaDe ya buscó el nombre
    productos: descuentos.map((d, i) => ({ id: i, nombre: d.alcance }))
});

/**
 * Lo que queda a la vista después de cobrar. Todo en centavos.
 * @param {{ cobrado: number, vuelto: number, falta: number|null }} p  falta: null si la orden quedó cobrada
 * @returns {{ vuelto: string, cobrado: string, dragomonedas: string }}
 */
export function textosCobrado({ cobrado, vuelto, falta }) {
    if (cobrado === 0) return { vuelto: '', cobrado: 'Cuenta cerrada. La mesa quedó libre.', dragomonedas: '' };
    return {
        vuelto: vuelto > 0 ? `Vuelto ${textoBs(vuelto)}` : '',
        cobrado: `Cobrado ${textoBs(cobrado)}. ${falta === null ? 'La mesa quedó libre.' : `Falta ${textoBs(falta)}.`}`,
        dragomonedas: 'Si el cliente quiere sus Dragomonedas, anota su número en papel.'
    };
}
