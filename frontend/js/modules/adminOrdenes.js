// Órdenes de un día para el administrador (#46, RF-13): quién abrió cada una y quién registró cada cobro.
// Muestra lo que responde GET /reportes/ordenes: no suma ni recalcula. Las órdenes anteriores a #46 no
// guardaron quién las abrió y dicen "sin registro".
import { authFetch } from '../api.js';
import { fechaLocalISO } from '../utils.js';
import { quienYCuando } from './adminCierres.js';

export const ESTADOS = { ABIERTA: 'Abierta', PARCIAL: 'Pago parcial', COBRADA: 'Cobrada' };
const TIPOS = { EFECTIVO: 'efectivo', QR: 'QR' };
const SIN_REGISTRO = { nombre: 'Sin registro' };

export const bs = (n) => `Bs ${Number(n).toFixed(2)}`;

// "Beto · 21:40 · Bs 30.00 efectivo + Bs 5.00 QR"
export function textoPagos(cobro) {
    return cobro.pagos.map((p) => `${bs(p.monto)} ${TIPOS[p.tipo] ?? p.tipo}`).join(' + ');
}

function textoDelCobro(cobro, fecha) {
    const pagos = textoPagos(cobro);
    return `${quienYCuando(cobro.registrado_por ?? SIN_REGISTRO, cobro.fecha, fecha)} · ${pagos}`;
}

// Una línea por cobro. Una cuenta que no debía nada (descuento del 100 %) se cierra sin pago: no hay cobro
export function textosDeCobros(orden, fecha) {
    if (orden.cobros.length > 0) return orden.cobros.map((cobro) => textoDelCobro(cobro, fecha));
    return [orden.estado === 'COBRADA' ? 'Cerrada sin pago' : '—'];
}

// Las celdas de una orden, en el orden de las columnas de admin-ordenes.html. Cada celda es una lista de líneas
export function celdasDeLaOrden(orden, fecha) {
    return [
        [`#${orden.id}`],
        [orden.mesa?.nombre ?? 'Sin mesa'],
        [quienYCuando(orden.abierta_por ?? SIN_REGISTRO, orden.abierta_en, fecha)],
        [ESTADOS[orden.estado] ?? orden.estado],
        [bs(orden.total)],
        textosDeCobros(orden, fecha)
    ];
}

// Convierte el texto de un estado ("Abierta") en su etiqueta de color
export function marcarEstado(elemento) {
    const clave = Object.keys(ESTADOS).find((k) => ESTADOS[k] === elemento.textContent);
    if (clave) elemento.className = `estado-orden estado-${clave}`;
}

const $ = (id) => document.getElementById(id);

// Todo entra con textContent: los nombres los escribe una persona
function pintarFilas({ fecha, ordenes }) {
    const cuerpo = $('ordenes-dia-filas');
    cuerpo.replaceChildren();
    for (const orden of ordenes) {
        const fila = cuerpo.insertRow();
        for (const lineas of celdasDeLaOrden(orden, fecha)) {
            const celda = fila.insertCell();
            for (const texto of lineas) {
                const linea = document.createElement('div');
                linea.textContent = texto;
                celda.append(linea);
            }
        }
        marcarEstado(fila.cells[3].firstChild); // columna Estado
    }
}

let pedido = 0; // si se cambia el día antes de que llegue la respuesta, la anterior no se pinta

async function cargar() {
    const fecha = $('ordenes-dia-fecha').value;
    if (!fecha) return;
    const este = ++pedido;
    const estado = $('ordenes-dia-estado');
    estado.textContent = 'Cargando…';
    $('ordenes-dia-filas').replaceChildren();
    try {
        const res = await authFetch(`/reportes/ordenes?fecha=${encodeURIComponent(fecha)}`);
        const datos = await res.json().catch(() => null);
        if (este !== pedido || !estado.isConnected) return;
        if (!res.ok || !datos) throw new Error(datos?.message || 'No se pudieron cargar las órdenes.');
        pintarFilas(datos);
        const cuantas = datos.ordenes.length;
        estado.textContent =
            cuantas === 0 ? 'No se abrió ninguna orden ese día.' : `${cuantas} ${cuantas === 1 ? 'orden' : 'órdenes'}`;
    } catch (error) {
        if (este === pedido) estado.textContent = error.message;
    }
}

export function initAdminOrdenes() {
    const fecha = $('ordenes-dia-fecha');
    fecha.value = fechaLocalISO();
    fecha.addEventListener('change', cargar);
    void cargar();
}
