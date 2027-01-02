// Control de descuentos del administrador (#39, RF-49). Lista todos los descuentos aplicados, con
// el motivo y quién los aplicó, filtrable por fechas (días de Bolivia) y por empleado.
import { authFetch } from '../api.js';
import { escaparHTML, mostrarNotificacion, textoFechaHora, textoMesa } from '../utils.js';

const $ = (id) => document.getElementById(id);
const bs = (n) => `Bs ${Number(n || 0).toFixed(2)}`;

// Solo llena un filtro: si falla se avisa, y la tabla se carga igual (#583)
async function cargarEmpleados() {
    const selector = $('descuentos-empleado');
    try {
        const res = await authFetch('/empleados');
        if (!res.ok) throw new Error('No se pudo consultar a los empleados');
        const empleados = await res.json();
        const opcionesHTML = (Array.isArray(empleados) ? empleados : empleados.data || [])
            .map((e) => `<option value="${escaparHTML(e.id)}">${escaparHTML(e.nombre)}</option>`)
            .join('');
        selector.insertAdjacentHTML('beforeend', opcionesHTML);
    } catch {
        if (!selector.isConnected) return; // ya se cambió de sección
        mostrarNotificacion(
            'Error',
            'No se pudo cargar la lista de empleados del filtro. Para volver a intentarlo, entra de nuevo a Descuentos.'
        );
    }
}

export function textoResumen({ cantidad, descontado }) {
    return {
        cantidad: `${cantidad} ${cantidad === 1 ? 'descuento' : 'descuentos'}`,
        total: `${bs(descontado)} en total`
    };
}

// Lo que se ve al abrir un descuento, como [nombre, valor]. Sin Dragomonedas o sin reserva, esa parte no sale
export function partesDelDetalle({ orden, hora, item, canje }) {
    const partes = [['Se aplicó a', item ? item.nombre : 'Toda la cuenta']];
    if (canje) {
        const telefono = canje.telefono ? ` (${canje.telefono})` : '';
        partes.push(['Dragomonedas', `${canje.monedas} de ${canje.nombre || 'Sin nombre'}${telefono}`]);
    }
    const { reserva } = orden;
    if (reserva) partes.push(['Reserva', `${reserva.cliente || 'Sin nombre'}, ${textoFechaHora(reserva.hora)}`]);
    partes.push(['Hora', `La orden se abrió a las ${orden.hora} y se descontó a las ${hora}`]);
    return partes;
}

function filaHTML(d) {
    const { orden } = d;
    const valor = d.tipo === 'MONTO' ? bs(d.valor) : `${Number(d.valor)} %`;
    const empleadoHTML = d.empleado ? escaparHTML(d.empleado.nombre) : '<span class="sin-registro">sin registro</span>';
    const motivoHTML = d.motivo ? escaparHTML(d.motivo) : '<span class="sin-registro">sin motivo</span>';
    const detalleHTML = partesDelDetalle(d)
        .map(([nombre, dato]) => `<div><dt>${escaparHTML(nombre)}</dt><dd>${escaparHTML(dato)}</dd></div>`)
        .join('');
    const idDetalleHTML = `detalle-descuento-${escaparHTML(d.id)}`;
    return `<tr class="descuento-fila">
            <td>${escaparHTML(textoFechaHora(d.fecha))}</td>
            <td><b>#${escaparHTML(orden.id)}</b> · ${escaparHTML(orden.cobrada ? 'cobrada' : 'abierta')}</td>
            <td>${escaparHTML(textoMesa(d.mesa, '—'))}</td>
            <td class="monto">${escaparHTML(valor)}</td>
            <td class="monto">${escaparHTML(bs(d.descontado))}</td>
            <td>${motivoHTML}</td>
            <td>${empleadoHTML}</td>
            <td class="abre">
                <button type="button" class="boton-detalle boton-plano" aria-expanded="false"
                    aria-controls="${idDetalleHTML}" aria-label="Detalle del descuento de la orden #${escaparHTML(orden.id)}">
                    <i class="fa-solid fa-chevron-down" aria-hidden="true"></i>
                </button>
            </td>
        </tr>
        <tr id="${idDetalleHTML}" hidden>
            <td colspan="8"><dl class="detalle-descuento">${detalleHTML}</dl></td>
        </tr>`;
}

// Un toque en la fila (o Enter en su flecha) abre o cierra el detalle que va debajo
export function alternarDetalle(fila) {
    const boton = fila.querySelector('.boton-detalle');
    const abierto = boton.getAttribute('aria-expanded') !== 'true';
    boton.setAttribute('aria-expanded', String(abierto));
    boton.firstElementChild.className = `fa-solid fa-chevron-${abierto ? 'up' : 'down'}`;
    fila.nextElementSibling.hidden = !abierto;
}

function pintar({ descuentos, totales }) {
    const resumen = textoResumen(totales);
    $('resumen-descuentos').innerHTML = `<b>${escaparHTML(resumen.cantidad)}</b> · ${escaparHTML(resumen.total)}`;
    $('nota-descuentos').hidden = descuentos.length === 0;
    if (descuentos.length === 0) {
        $('tabla-descuentos-cuerpo').innerHTML = '<tr><td colspan="8">No hay descuentos con estos filtros.</td></tr>';
        return;
    }
    const filasHTML = descuentos.map(filaHTML).join('');
    $('tabla-descuentos-cuerpo').innerHTML = filasHTML;
}

let pedido = 0; // si se filtra otra vez antes de la respuesta, la vieja no se pinta

async function cargarDescuentos() {
    const filtros = new URLSearchParams();
    const desde = $('descuentos-desde').value;
    const hasta = $('descuentos-hasta').value;
    const empleado = $('descuentos-empleado').value;
    if (desde || hasta) {
        filtros.set('desde', desde || hasta);
        filtros.set('hasta', hasta || desde);
    }
    if (empleado) filtros.set('empleado_id', empleado);
    if ($('descuentos-con-canje').checked) filtros.set('con_canje', '1');

    const este = ++pedido;
    const error = $('error-descuentos');
    error.hidden = true;
    try {
        // Sin red, el mensaje del navegador viene en inglés
        const res = await authFetch(`/descuentos?${filtros}`).catch(() => {
            throw new Error('No se pudieron cargar los descuentos. Revisa la conexión y toca «Filtrar».');
        });
        const cuerpo = await res.json().catch(() => null);
        if (este !== pedido || !error.isConnected) return;
        if (!res.ok || !cuerpo) throw new Error(cuerpo?.message || 'No se pudieron cargar los descuentos.');
        pintar(cuerpo);
    } catch (fallo) {
        if (este !== pedido) return;
        // Lo que hay en la tabla es de otros filtros: se quita
        $('tabla-descuentos-cuerpo').innerHTML = '';
        $('resumen-descuentos').textContent = '';
        $('nota-descuentos').hidden = true;
        error.textContent = fallo.message;
        error.hidden = false;
    }
}

export async function initAdminDescuentos() {
    const filtros = $('filtros-descuentos');
    filtros.addEventListener('submit', (e) => {
        e.preventDefault();
        cargarDescuentos();
    });
    $('descuentos-limpiar').addEventListener('click', () => {
        filtros.reset();
        cargarDescuentos();
    });
    $('tabla-descuentos-cuerpo').addEventListener('click', (e) => {
        const fila = e.target.closest('.descuento-fila');
        if (fila) alternarDetalle(fila);
    });
    await Promise.all([cargarDescuentos(), cargarEmpleados()]);
}
