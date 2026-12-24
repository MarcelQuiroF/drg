// Historial de cierres de caja del administrador (#347, RF-22 y RF-23). Muestra lo que quedó guardado en
// cada cierre (GET /jornadas/cierres): no suma ni recalcula. Lo que un cierre viejo no guardó se muestra
// como "No se anotó", que no es lo mismo que 0.
import { authFetch } from '../api.js';
import { textoDiferencia } from '../arqueo.js';
import { fechaLocalISO, horaLocal } from '../utils.js';

const SIN_DATO = 'No se anotó';

const bs = (n) => (n === null || n === undefined ? SIN_DATO : `Bs ${Number(n).toFixed(2)}`);
const fechaCorta = (fecha) => fecha.split('-').reverse().join('/');
const nombre = (empleado) => empleado?.nombre ?? '—';

// "Ana · 22:10". Si fue otro día (se cerró pasada la medianoche), lleva también la fecha.
export function quienYCuando(empleado, instante, fecha) {
    const dia = fechaLocalISO(new Date(instante));
    const otroDia = dia === fecha ? '' : `${fechaCorta(dia)} `;
    return `${nombre(empleado)} · ${otroDia}${horaLocal(new Date(instante))}`;
}

// Los montos y la nota de un cierre guardado. `caja` no existe en los cierres anteriores al arqueo (#65).
export function montosDelCierre(resumen, montoInicial) {
    const caja = resumen?.caja;
    let diferencia = SIN_DATO;
    // Con arqueo pero sin monto inicial no hubo con qué comparar (día abierto antes de #65)
    if (caja) diferencia = textoDiferencia(caja.diferencia);
    return {
        efectivo: bs(resumen?.efectivo),
        qr: bs(resumen?.qr),
        inicial: bs(montoInicial),
        contado: bs(caja?.contado),
        diferencia,
        nota: caja ? (caja.nota ?? '—') : SIN_DATO
    };
}

// Las celdas de un día, en el orden de las columnas de admin-cierres.html
export function celdasDelDia(jornada) {
    const { fecha, abridor, cerrador, abierta_en: abiertaEn, cerrada_en: cerradaEn } = jornada;
    const m = montosDelCierre(jornada.resumen, jornada.monto_inicial);
    return [
        fechaCorta(fecha),
        quienYCuando(abridor, abiertaEn, fecha),
        quienYCuando(cerrador, cerradaEn, fecha),
        m.efectivo,
        m.qr,
        m.inicial,
        m.contado,
        m.diferencia,
        m.nota
    ];
}

// Para pintar la columna Diferencia: cuadra, no cuadra o no se anotó (entonces, sin color)
export function claseDeDiferencia(resumen) {
    const diferencia = resumen?.caja?.diferencia;
    if (diferencia === null || diferencia === undefined) return '';
    return diferencia === 0 ? 'cuadra' : 'no-cuadra';
}

// Por cada reapertura: quién, cuándo y por qué, y el cierre que se deshizo
export function textosDeReapertura(jornada) {
    const { fecha, monto_inicial: montoInicial } = jornada;
    return (jornada.reaperturas ?? []).map((r) => {
        const m = montosDelCierre(r.resumen_anterior, montoInicial);
        return {
            reapertura: `Reabierto por ${quienYCuando(r.reabridor, r.reabierta_en, fecha)}. Motivo: ${r.motivo}`,
            anterior:
                `Cierre anterior (${quienYCuando(r.cerradorAnterior, r.cierre_anterior_en, fecha)}): ` +
                `efectivo ${m.efectivo} · QR ${m.qr} · contado ${m.contado} · arqueo: ${m.diferencia} · nota ${m.nota}`
        };
    });
}

const $ = (id) => document.getElementById(id);

// Todo entra con textContent: el motivo y la nota los escribe una persona
function pintarFilas(cierres) {
    const cuerpo = $('cierres-filas');
    cuerpo.replaceChildren();
    for (const jornada of cierres) {
        const fila = cuerpo.insertRow();
        for (const texto of celdasDelDia(jornada)) fila.insertCell().textContent = texto;
        fila.cells[7].className = claseDeDiferencia(jornada.resumen); // columna Diferencia

        const reaperturas = textosDeReapertura(jornada);
        if (reaperturas.length === 0) continue;
        const detalle = cuerpo.insertRow();
        detalle.className = 'reapertura-cierre';
        const celda = detalle.insertCell();
        celda.colSpan = fila.cells.length;
        for (const { reapertura, anterior } of reaperturas) {
            for (const texto of [reapertura, anterior]) {
                const linea = document.createElement('div');
                linea.textContent = texto;
                celda.append(linea);
            }
        }
    }
}

function pintarPaginas({ pagina, total, por_pagina: porPagina }) {
    const paginas = Math.max(1, Math.ceil(total / porPagina));
    const boton = (texto, destino, activo) => {
        const elemento = document.createElement('button');
        elemento.type = 'button';
        elemento.className = 'btn-limpiar';
        elemento.textContent = texto;
        elemento.disabled = !activo;
        elemento.addEventListener('click', () => cargar(destino));
        return elemento;
    };
    $('cierres-paginas').replaceChildren(
        boton('Más nuevos', pagina - 1, pagina > 1),
        `Página ${pagina} de ${paginas} · ${total} ${total === 1 ? 'día cerrado' : 'días cerrados'}`,
        boton('Más viejos', pagina + 1, pagina < paginas)
    );
}

async function cargar(pagina) {
    const estado = $('cierres-estado');
    estado.textContent = 'Cargando…';
    try {
        const res = await authFetch(`/jornadas/cierres?pagina=${pagina}`);
        const datos = await res.json().catch(() => null);
        if (!res.ok || !datos) throw new Error(datos?.message || 'No se pudieron cargar los cierres.');
        pintarFilas(datos.cierres);
        pintarPaginas(datos);
        estado.textContent = datos.total === 0 ? 'Todavía no se cerró ningún día.' : '';
    } catch (error) {
        estado.textContent = error.message;
    }
}

export function initAdminCierres() {
    void cargar(1);
}
