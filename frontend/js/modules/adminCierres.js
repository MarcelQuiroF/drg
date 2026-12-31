// Historial de cierres de caja del administrador (#347, RF-22 y RF-23). Muestra lo que quedó guardado en
// cada cierre (GET /jornadas/cierres): no suma ni recalcula. Lo que un cierre viejo no guardó se muestra
// como "No se anotó", que no es lo mismo que 0.
import { authFetch } from '../api.js';
import { textoDiferencia } from '../arqueo.js';
import { fechaLocalISO, horaLocal, textoFecha } from '../utils.js';

const SIN_DATO = 'No se anotó';

const bs = (n) => (n === null || n === undefined ? SIN_DATO : `Bs ${Number(n).toFixed(2)}`);
const nombre = (empleado) => empleado?.nombre ?? '—';

// '22:10'. Si fue otro día (se cerró pasada la medianoche), lleva también la fecha: '00:30 del 21/12/2026'
export function horaDelDia(instante, fecha) {
    const dia = fechaLocalISO(new Date(instante));
    const hora = horaLocal(new Date(instante));
    return dia === fecha ? hora : `${hora} del ${textoFecha(dia)}`;
}

// Quién abrió y quién cerró: un solo nombre si fue la misma persona
export function quienDelDia({ fecha, abridor, cerrador, abierta_en: abiertaEn, cerrada_en: cerradaEn }) {
    const misma = abridor && cerrador && abridor.id === cerrador.id;
    return {
        nombres: misma ? [nombre(abridor)] : [`Abrió ${nombre(abridor)}`, `Cerró ${nombre(cerrador)}`],
        horas: `De ${horaDelDia(abiertaEn, fecha)} a ${horaDelDia(cerradaEn, fecha)}`
    };
}

// Los montos y la nota de un cierre guardado. `caja` no existe en los cierres anteriores al arqueo (#65).
// Lo que debería haber sale de `caja.esperado`: es lo que se guardó al cerrar, no una suma de esta pantalla.
export function montosDelCierre(resumen, montoInicial) {
    const caja = resumen?.caja;
    let esperado = SIN_DATO;
    let diferencia = SIN_DATO;
    // Con arqueo pero sin monto inicial no hubo con qué comparar (día abierto antes de #65)
    if (caja) {
        esperado = caja.esperado === null ? 'No se puede calcular' : bs(caja.esperado);
        diferencia = textoDiferencia(caja.diferencia);
    }
    return {
        efectivo: bs(resumen?.efectivo),
        qr: bs(resumen?.qr),
        inicial: bs(montoInicial),
        esperado,
        contado: bs(caja?.contado),
        diferencia,
        nota: caja ? (caja.nota ?? '—') : SIN_DATO
    };
}

// Las celdas de un día, en el orden de las columnas de admin-cierres.html. La de Quién no es un texto:
// lleva los nombres y, abajo, las horas.
export function celdasDelDia(jornada) {
    const m = montosDelCierre(jornada.resumen, jornada.monto_inicial);
    return [
        textoFecha(jornada.fecha),
        quienDelDia(jornada),
        m.inicial,
        m.efectivo,
        m.esperado,
        m.contado,
        m.diferencia,
        m.qr,
        m.nota
    ];
}

// El color de la etiqueta de Diferencia: cuadra, faltan o sobran. Sin diferencia anotada no lleva etiqueta
export function claseDeDiferencia(resumen) {
    const diferencia = resumen?.caja?.diferencia;
    if (diferencia === null || diferencia === undefined) return '';
    if (diferencia === 0) return 'cuadra';
    return diferencia < 0 ? 'faltan' : 'sobran';
}

// Por cada reapertura: quién, cuándo y por qué, y el cierre que se deshizo
export function textosDeReapertura(jornada) {
    const { fecha, monto_inicial: montoInicial } = jornada;
    return (jornada.reaperturas ?? []).map((r) => {
        const anterior = r.resumen_anterior;
        const m = montosDelCierre(anterior, montoInicial);
        const partes = [`efectivo ${m.efectivo}`, `QR ${m.qr}`, `contado ${m.contado}`];
        if (anterior?.caja) partes.push(m.diferencia);
        // La nota explica una diferencia de ese cierre: si la hubo, no se pierde
        if (anterior?.caja?.nota) partes.push(`nota: ${anterior.caja.nota}`);
        return {
            reapertura: `${nombre(r.reabridor)} reabrió el día a las ${horaDelDia(r.reabierta_en, fecha)}: ${r.motivo}`,
            anterior: `Antes de reabrir: ${partes.join(' · ')}`
        };
    });
}

// La línea de abajo de la tabla. Con una sola página no hay a dónde ir: solo dice cuántos días son
export function textoPaginas({ pagina, total, por_pagina: porPagina }) {
    const paginas = Math.max(1, Math.ceil(total / porPagina));
    const dias = `${total} ${total === 1 ? 'día cerrado' : 'días cerrados'}`;
    return { paginas, texto: paginas > 1 ? `Página ${pagina} de ${paginas} · ${dias}` : dias };
}

const $ = (id) => document.getElementById(id);

function celdaMonto(fila, texto) {
    const celda = fila.insertCell();
    celda.className = 'monto';
    celda.textContent = texto;
    return celda;
}

function pintarQuien(celda, { nombres, horas }) {
    celda.className = 'quien dato-dos';
    for (const texto of nombres) {
        const linea = document.createElement('div');
        linea.textContent = texto;
        celda.append(linea);
    }
    const abajo = document.createElement('small');
    abajo.textContent = horas;
    celda.append(abajo);
}

// Todo entra con textContent: el motivo y la nota los escribe una persona
function pintarFilas(cierres) {
    const cuerpo = $('cierres-filas');
    cuerpo.replaceChildren();
    for (const jornada of cierres) {
        const fila = cuerpo.insertRow();
        const [dia, quien, ...resto] = celdasDelDia(jornada);
        const celdaDia = fila.insertCell();
        celdaDia.className = 'clave';
        celdaDia.textContent = dia;
        pintarQuien(fila.insertCell(), quien);
        // Las cinco primeras son montos, después Diferencia, QR y Nota
        const nota = resto.pop();
        const [inicial, efectivo, esperado, contado, diferencia, qr] = resto;
        for (const texto of [inicial, efectivo, esperado, contado]) celdaMonto(fila, texto);
        const clase = claseDeDiferencia(jornada.resumen);
        const celdaDiferencia = celdaMonto(fila, clase ? '' : diferencia);
        if (clase) {
            const etiqueta = document.createElement('span');
            etiqueta.className = `etiqueta-diferencia ${clase}`;
            etiqueta.textContent = diferencia;
            celdaDiferencia.append(etiqueta);
        }
        celdaMonto(fila, qr);
        fila.insertCell().textContent = nota;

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

function pintarPaginas(datos) {
    const { pagina, total } = datos;
    const { paginas, texto } = textoPaginas(datos);
    const boton = (etiqueta, destino, activo) => {
        const elemento = document.createElement('button');
        elemento.type = 'button';
        elemento.className = 'btn-limpiar';
        elemento.textContent = etiqueta;
        elemento.disabled = !activo;
        elemento.addEventListener('click', () => cargar(destino));
        return elemento;
    };
    let partes = [texto];
    if (paginas > 1) {
        partes = [
            boton('Más nuevos', pagina - 1, pagina > 1),
            texto,
            boton('Más viejos', pagina + 1, pagina < paginas)
        ];
    }
    $('cierres-paginas').replaceChildren(...(total === 0 ? [] : partes));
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
