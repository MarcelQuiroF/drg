import { authFetch } from '../api.js';
import { fechaLocalISO, horaLocal } from '../utils.js';
import { bs, ESTADOS, marcarEstado, textoPagos } from './adminOrdenes.js';

const campo = (nombre) => document.getElementById('op-' + nombre);
const momento = (fecha) => fechaLocalISO(fecha) + ' ' + horaLocal(fecha);

export function presentarOperaciones({ ordenes, cobros, totales: t }) {
    return {
        resumen: `Órdenes abiertas: ${t.ordenes_abiertas} · Órdenes con cobros: ${t.ordenes_cobradas} · Cobros: ${t.cobros}`,
        montos: `Efectivo: ${bs(t.efectivo)} · QR: ${bs(t.qr)} · Total recibido: ${bs(t.total)}`,
        ordenes: ordenes.map((o) => [
            '#' + o.id,
            o.mesa?.nombre ?? 'Sin mesa',
            momento(o.abierta_en),
            ESTADOS[o.estado] ?? o.estado,
            bs(o.total)
        ]),
        cobros: cobros.map((c) => [
            '#' + c.id,
            '#' + c.orden_id,
            c.mesa?.nombre ?? 'Sin mesa',
            momento(c.fecha),
            bs(c.monto),
            textoPagos(c)
        ])
    };
}

function tabla(nombre, filas, columnas, columnaEstado) {
    const cuerpo = campo(nombre);
    cuerpo.replaceChildren();
    if (!filas.length) {
        const celda = cuerpo.insertRow().insertCell();
        celda.colSpan = columnas;
        celda.textContent = 'Sin registros en este rango.';
    }
    for (const valores of filas) {
        const fila = cuerpo.insertRow();
        for (const [i, valor] of valores.entries()) {
            const texto = document.createElement('span');
            texto.textContent = valor;
            if (i === columnaEstado) marcarEstado(texto);
            fila.insertCell().append(texto);
        }
    }
}

async function consultar(sufijo) {
    const res = await authFetch('/reportes/operaciones' + sufijo);
    const datos = await res.json().catch(() => null);
    if (!res.ok || !datos) throw new Error(datos?.message || 'No se pudo cargar el reporte.');
    return datos;
}

export async function initAdminOperaciones() {
    const empleado = campo('empleado');
    const desde = campo('desde');
    const hasta = campo('hasta');
    const estado = campo('estado');
    const resultado = campo('resultado');
    desde.value = hasta.value = fechaLocalISO();
    let pedido = 0;
    async function cargar() {
        const actual = ++pedido;
        resultado.hidden = true;
        if (!empleado.value || !desde.value || !hasta.value || desde.value > hasta.value) {
            estado.textContent = 'Elige un empleado y un rango de fechas válido.';
            return;
        }
        estado.textContent = 'Cargando…';
        const filtros = new URLSearchParams({ empleado_id: empleado.value, desde: desde.value, hasta: hasta.value });
        try {
            const datos = await consultar('?' + filtros);
            if (actual !== pedido || !estado.isConnected) return;
            const vista = presentarOperaciones(datos);
            campo('resumen').textContent = vista.resumen;
            campo('montos').textContent = vista.montos;
            tabla('ordenes', vista.ordenes, 5, 3);
            tabla('cobros', vista.cobros, 6);
            estado.textContent = vista.ordenes.length || vista.cobros.length ? '' : 'Sin operaciones en este rango.';
            resultado.hidden = false;
        } catch (error) {
            if (actual === pedido) estado.textContent = error.message;
        }
    }
    try {
        const lista = await consultar('/empleados');
        if (!estado.isConnected) return;
        for (const e of lista) empleado.add(new Option(e.nombre + (e.baja ? ' (baja)' : ''), e.id));
        empleado.disabled = !lista.length;
        estado.textContent = lista.length ? 'Elige un empleado para consultar sus operaciones.' : 'No hay empleados.';
        for (const filtro of [empleado, desde, hasta]) filtro.addEventListener('input', cargar);
    } catch (error) {
        estado.textContent = error.message;
    }
}
