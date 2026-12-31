import { authFetch } from '../api.js';
import { fechaLocalISO, textoFechaHora } from '../utils.js';
import { bs, ESTADOS, marcarEstado, textoPagos } from './adminOrdenes.js';

const campo = (nombre) => document.getElementById('op-' + nombre);

const cuantos = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;

export function presentarOperaciones({ ordenes, cobros, totales: t }) {
    // Las que abrió y todavía no se cobraron enteras (una con pago parcial sigue abierta)
    const siguen = ordenes.filter((o) => o.estado !== 'COBRADA').length;
    return {
        tarjetas: [
            {
                titulo: 'Abrió',
                cifra: cuantos(t.ordenes_abiertas, 'orden', 'órdenes'),
                detalle: cuantos(siguen, 'sigue abierta', 'siguen abiertas')
            },
            {
                titulo: 'Registró',
                cifra: cuantos(t.cobros, 'cobro', 'cobros'),
                detalle: `de ${cuantos(t.ordenes_cobradas, 'orden', 'órdenes')}`
            },
            {
                titulo: 'Recibió',
                cifra: bs(t.total),
                detalle: `${bs(t.efectivo)} en efectivo · ${bs(t.qr)} por QR`
            }
        ],
        ordenes: ordenes.map((o) => [
            '#' + o.id,
            o.mesa?.nombre ?? 'Sin mesa',
            textoFechaHora(o.abierta_en),
            ESTADOS[o.estado] ?? o.estado,
            bs(o.total)
        ]),
        cobros: cobros.map((c) => [
            '#' + c.id,
            '#' + c.orden_id,
            c.mesa?.nombre ?? 'Sin mesa',
            textoFechaHora(c.fecha),
            bs(c.monto),
            textoPagos(c)
        ])
    };
}

function pintarTarjetas(tarjetas) {
    campo('cifras').replaceChildren(
        ...tarjetas.map(({ titulo, cifra, detalle }) => {
            const tarjeta = document.createElement('div');
            tarjeta.className = 'cifra';
            const partes = [
                ['span', titulo],
                ['b', cifra],
                ['span', detalle]
            ];
            for (const [etiqueta, texto] of partes) {
                const parte = document.createElement(etiqueta);
                parte.textContent = texto;
                tarjeta.append(parte);
            }
            return tarjeta;
        })
    );
}

function tabla(nombre, filas, columnaMonto, columnaEstado) {
    const cuerpo = campo(nombre);
    cuerpo.replaceChildren();
    if (!filas.length) {
        const celda = cuerpo.insertRow().insertCell();
        celda.colSpan = cuerpo.parentElement.tHead.rows[0].cells.length;
        celda.textContent = 'Sin registros en este rango.';
    }
    for (const valores of filas) {
        const fila = cuerpo.insertRow();
        for (const [i, valor] of valores.entries()) {
            const texto = document.createElement('span');
            texto.textContent = valor;
            if (i === columnaEstado) marcarEstado(texto);
            const celda = fila.insertCell();
            if (i === 0) celda.className = 'clave';
            if (i === columnaMonto) celda.className = 'monto';
            celda.append(texto);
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
        if (!empleado.value) {
            estado.textContent = 'Elige un empleado para ver sus ventas.';
            return;
        }
        if (!desde.value || !hasta.value || desde.value > hasta.value) {
            estado.textContent = 'Elige un empleado y un rango de fechas válido.';
            return;
        }
        estado.textContent = 'Cargando…';
        const filtros = new URLSearchParams({ empleado_id: empleado.value, desde: desde.value, hasta: hasta.value });
        try {
            const datos = await consultar('?' + filtros);
            if (actual !== pedido || !estado.isConnected) return;
            const vista = presentarOperaciones(datos);
            pintarTarjetas(vista.tarjetas);
            tabla('ordenes', vista.ordenes, 4, 3);
            tabla('cobros', vista.cobros, 4);
            estado.textContent =
                vista.ordenes.length || vista.cobros.length ? '' : 'No abrió ni cobró nada en esas fechas.';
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
        estado.textContent = lista.length ? 'Elige un empleado para ver sus ventas.' : 'No hay empleados.';
        for (const filtro of [empleado, desde, hasta]) filtro.addEventListener('input', cargar);
    } catch (error) {
        estado.textContent = error.message;
    }
}
