// Pantalla del día (#34): abre y cierra la jornada en el servidor. Antes el cierre era una marca
// en el localStorage de este navegador (otro navegador no la veía y el servidor seguía aceptando
// órdenes). Abrir y cerrar piden el CI y la contraseña de quien lo hace (RF-22, RN-16). Con el día
// cerrado, el administrador lo puede reabrir con un motivo y su firma (#35, RF-56). Al abrir se anota el
// dinero de la caja y al cerrar se cuenta otra vez (#65, RF-23).
import { authFetch, cerrarSesion } from './api.js';
import { leerCaja } from './almacenCaja.js';
import { crearAvisos, filasDelCierre, textoConteoAnterior } from './arqueo.js';
import { escaparHTML, ZONA_HORARIA } from './utils.js';

const $ = (id) => document.getElementById(id);

const fechaCorta = (fecha) => (fecha ? fecha.split('-').reverse().join('/') : '');
const hora = (instante) =>
    new Date(instante).toLocaleTimeString('es-BO', { timeZone: ZONA_HORARIA, hour: '2-digit', minute: '2-digit' });
const bs = (n) => `Bs ${Number(n || 0).toFixed(2)}`;

function mostrarResumen(jornada) {
    const contenedor = $('resumen-dia');
    if (!jornada?.resumen) {
        contenedor.hidden = true;
        return;
    }
    const filasHTML = filasDelCierre(jornada)
        .map(([nombre, valor]) => `<tr><td>${escaparHTML(nombre)}</td><td>${escaparHTML(valor)}</td></tr>`)
        .join('');
    contenedor.innerHTML = `<table>${filasHTML}</table>`;
    contenedor.hidden = false;
}

function mostrarOrdenesAbiertas(ordenes = []) {
    const contenedor = $('ordenes-abiertas');
    if (ordenes.length === 0) {
        contenedor.hidden = true;
        return;
    }
    const itemsHTML = ordenes
        .map(
            (o) =>
                `<li>${escaparHTML(o.mesa?.nombre ?? 'Sin mesa')} · orden ${escaparHTML(o.id)} · ${escaparHTML(bs(o.total))}</li>`
        )
        .join('');
    contenedor.innerHTML = `<p>Cobre o borre estas órdenes antes de cerrar el día:</p><ul>${itemsHTML}</ul>`;
    contenedor.hidden = false;
}

// RF-43 (#331): el servidor avisa de las llegadas sin confirmar. Se confirman en Asistencia, o se cierra
// igual con el botón que aparece aquí.
function mostrarSinConfirmar(asistencias = []) {
    const aviso = document.createElement('p');
    aviso.textContent =
        'Hay llegadas sin confirmar. Puede volver y confirmarlas en Asistencia, o cerrar así: el administrador las verá sin confirmar.';
    const lista = document.createElement('ul');
    for (const { empleado, estado, fecha_hora_llegada } of asistencias) {
        const li = document.createElement('li');
        li.textContent = `${empleado.nombre} · ${estado === 'PRESENTE' ? hora(fecha_hora_llegada) : estado}`;
        lista.append(li);
    }
    $('sin-confirmar').replaceChildren(aviso, lista);
    $('sin-confirmar').hidden = asistencias.length === 0;
    // Un solo botón a la vez: con el aviso a la vista, cerrar es cerrar sin confirmar
    $('btn-sin-confirmar').hidden = asistencias.length === 0;
    $('btn-dia').hidden = asistencias.length > 0;
}

// RF-23 (#65): lo contado no coincide. El servidor no dice cuánto falta o sobra: quien cierra cuenta otra vez
// y corrige el monto, o cierra con la diferencia. El resultado se ve con el día cerrado.
function mostrarNoCuadra(mensaje) {
    $('texto-no-cuadra').textContent = mensaje || '';
    $('no-cuadra').hidden = !mensaje;
    // La tarjeta tiene alto fijo: en una pantalla baja, el botón del aviso quedaría fuera de la vista
    if (mensaje) $('no-cuadra').scrollIntoView({ block: 'nearest' });
}

// Un mensaje en su lugar; vacío, lo oculta
function mostrarError(mensaje, id = 'error-dia') {
    $(id).textContent = mensaje || '';
    $(id).hidden = !mensaje;
}

// Las faltas que registró el cierre (RF-43, #335), para corregirlas en el momento si alguien se olvidó de marcar
function textoFaltas(faltas = []) {
    if (faltas.length === 0) return '';
    const nombres = faltas.map((f) => f.nombre).join(', ');
    return `Con falta: ${nombres}. Si alguien se olvidó de marcar, el administrador le quita el descuento.`;
}

// Una línea por reapertura: "Reabierto por X a las 21:10: motivo". Los datos de la API
// entran con textContent (no se interpretan como HTML).
function mostrarReaperturas(reaperturas = []) {
    const lista = $('reaperturas');
    lista.replaceChildren(
        ...reaperturas.map((r) => {
            const li = document.createElement('li');
            const quien = r.reabridor?.nombre ?? 'el administrador';
            li.textContent = `Reabierto por ${quien} a las ${hora(r.reabierta_en)}: ${r.motivo}`;
            return li;
        })
    );
    lista.hidden = reaperturas.length === 0;
}

let estadoActual = null;
let jornadaMostrada = null;
const avisos = crearAvisos();

function pintar({ abierta, jornada }) {
    estadoActual = abierta;
    $('titulo-estado').textContent = abierta ? 'ABIERTO' : 'CERRADO';
    mostrarError('');
    mostrarError('', 'error-reabrir');
    mostrarOrdenesAbiertas([]);
    mostrarSinConfirmar([]);
    mostrarNoCuadra('');
    avisos.olvidar();
    mostrarError('', 'faltas-dia');
    mostrarReaperturas(jornada?.reaperturas);
    mostrarError(abierta ? textoConteoAnterior(jornada?.reaperturas) : '', 'conteo-anterior');
    $('dia-monto').value = $('nota-arqueo').value = '';
    $('dia-contrasenia').value = '';
    $('reabrir-contrasenia').value = '';
    jornadaMostrada = jornada;

    if (abierta) {
        $('texto-estado').textContent =
            `El día ${fechaCorta(jornada.fecha)} está abierto desde las ${hora(jornada.abierta_en)}` +
            (jornada.abridor ? ` (lo abrió ${jornada.abridor.nombre}).` : '.');
        $('texto-form').textContent =
            'Para cerrar el día, cuente el dinero de la caja y escriba el total, su CI y su contraseña. Quien tenía turno y no marcó su llegada queda con falta.';
        $('btn-dia').textContent = 'CERRAR EL DÍA';
        mostrarResumen(null);
        $('reabrir').hidden = true;
        $('btn-volver').hidden = false;
    } else {
        $('texto-estado').textContent = jornada
            ? `El día ${fechaCorta(jornada.fecha)} se cerró a las ${hora(jornada.cerrada_en)}` +
              (jornada.cerrador ? ` (lo cerró ${jornada.cerrador.nombre}).` : '.')
            : 'Todavía no se abrió ningún día.';
        $('texto-form').textContent =
            'Para abrir el día, escriba el dinero que hay en la caja (0 si no hay), su CI y su contraseña.';
        $('btn-dia').textContent = 'ABRIR EL DÍA';
        mostrarResumen(jornada);
        // Solo se reabre el último día cerrado: el que muestra esta pantalla (⚠ valor de prueba, P-09)
        $('reabrir').hidden = !jornada;
        $('btn-volver').hidden = true;
    }
    $('form-dia').hidden = false;
}

async function cargarEstado() {
    const res = await authFetch('/jornadas/actual');
    if (!res.ok) {
        $('texto-estado').textContent = 'No se pudo consultar el estado del día.';
        return;
    }
    pintar(await res.json());
}

async function sinSubir() {
    try {
        return (await leerCaja()).cola.length;
    } catch {
        return 0; // un navegador sin IndexedDB no es la caja
    }
}

async function enviar(e) {
    e.preventDefault();
    mostrarError('');
    const abrir = !estadoActual;
    // El botón que se pulsó acepta su aviso; con Enter se envía sin aceptar nada nuevo
    if (e.submitter === $('btn-sin-confirmar')) avisos.aceptarSinConfirmar();
    if (e.submitter === $('btn-con-diferencia')) avisos.aceptarDiferencia();
    const datos = {
        ci: $('dia-ci').value.trim(),
        contrasenia: $('dia-contrasenia').value,
        ...(abrir
            ? { monto_inicial: $('dia-monto').value }
            : { monto_contado: $('dia-monto').value, ...avisos.cuerpo($('nota-arqueo').value) })
    };
    const ruta = abrir ? '/jornadas' : '/jornadas/actual/cerrar';

    // ADR-016, decisión 15: la caja no ofrece cerrar mientras tenga operaciones sin subir
    if (!abrir && (await sinSubir()) > 0) {
        mostrarError('Todavía hay operaciones hechas sin internet sin subir: espere a que se suban y vuelva a cerrar.');
        return;
    }

    const botones = [$('btn-dia'), $('btn-sin-confirmar'), $('btn-con-diferencia')];
    botones.forEach((boton) => (boton.disabled = true));
    try {
        const res = await authFetch(ruta, { method: 'POST', body: JSON.stringify(datos) });
        const cuerpo = await res.json().catch(() => ({}));
        if (!res.ok) {
            const noCuadra = cuerpo.codigo === 'ARQUEO_NO_CUADRA';
            if (!cuerpo.asistenciasSinConfirmar && !noCuadra) {
                mostrarError(cuerpo.message || 'No se pudo completar la operación.');
            }
            mostrarNoCuadra(noCuadra && cuerpo.message);
            mostrarOrdenesAbiertas(cuerpo.ordenesAbiertas);
            mostrarSinConfirmar(cuerpo.asistenciasSinConfirmar);
            return;
        }
        if (abrir) {
            window.location.href = 'index.html';
            return;
        }
        pintar({ abierta: false, jornada: cuerpo.jornada });
        mostrarError(textoFaltas(cuerpo.faltas), 'faltas-dia');
    } finally {
        botones.forEach((boton) => (boton.disabled = false));
    }
}

// Reabrir el día que se ve en pantalla. Firma el administrador (dia.reabrir); la sesión puede ser
// la del cajero que presta la pantalla. Igual que al abrir, después vuelve a la pantalla principal.
async function reabrir(e) {
    e.preventDefault();
    mostrarError('', 'error-reabrir');
    const datos = {
        motivo: $('reabrir-motivo').value.trim(),
        ci: $('reabrir-ci').value.trim(),
        contrasenia: $('reabrir-contrasenia').value
    };
    $('btn-reabrir').disabled = true;
    try {
        const res = await authFetch(`/jornadas/${jornadaMostrada.id}/reabrir`, {
            method: 'POST',
            body: JSON.stringify(datos)
        });
        const cuerpo = await res.json().catch(() => ({}));
        if (!res.ok) {
            mostrarError(cuerpo.message || 'No se pudo reabrir el día.', 'error-reabrir');
            return;
        }
        window.location.href = 'index.html';
    } finally {
        $('btn-reabrir').disabled = false;
    }
}

document.addEventListener('DOMContentLoaded', () => {
    $('form-dia').addEventListener('submit', enviar);
    $('form-reabrir').addEventListener('submit', reabrir);
    // Con otro monto hay que volver a comparar: se quita el aviso y lo que se había aceptado
    $('dia-monto').addEventListener('input', () => {
        avisos.olvidarDiferencia();
        mostrarNoCuadra('');
    });
    // Al desplegar la reapertura, el foco va al motivo (y la tarjeta se desplaza hasta el formulario)
    $('reabrir').addEventListener('toggle', () => {
        if ($('reabrir').open) $('reabrir-motivo').focus();
    });
    $('btn-volver').addEventListener('click', () => {
        window.location.href = 'index.html';
    });
    $('btn-salir').addEventListener('click', cerrarSesion);
    cargarEstado();
});
