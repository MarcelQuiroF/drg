// Pantalla del día (#34): abre y cierra la jornada en el servidor. Antes el cierre era una marca
// en el localStorage de este navegador (otro navegador no la veía y el servidor seguía aceptando
// órdenes). Abrir y cerrar piden el CI y la contraseña de quien lo hace (RF-22, RN-16). Con el día
// cerrado, el administrador lo puede reabrir con un motivo y su firma (#35, RF-56). Al abrir se anota el
// dinero de la caja y al cerrar se cuenta otra vez (#65, RF-23).
import { authFetch, cerrarSesion } from './api.js';
import { leerCaja } from './almacenCaja.js';
import {
    crearAvisos,
    filasDelCierre,
    textoConteoAnterior,
    textoSinConfirmar,
    textoSinEntregar,
    textosSinEntregar
} from './arqueo.js';
import { escaparHTML, horaLocal, textoDinero, textoFecha, textoMesa } from './utils.js';

const $ = (id) => document.getElementById(id);

const SIN_CONEXION = 'No hay conexión con el servidor. Revisa internet e inténtalo otra vez.';
// Cada aviso del cierre y el botón que lo acepta
const AVISOS = ['sin-confirmar', 'sin-entregar', 'no-cuadra'];
const BOTON_DEL_AVISO = {
    'sin-confirmar': 'btn-sin-confirmar',
    'sin-entregar': 'btn-sin-entregar',
    'no-cuadra': 'btn-con-diferencia'
};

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
                `<li>${escaparHTML(textoMesa(o.mesa))} · orden ${escaparHTML(o.id)} · ${escaparHTML(textoDinero(o.total))}</li>`
        )
        .join('');
    contenedor.innerHTML = `<p>Cobra o borra estas órdenes antes de cerrar el día:</p><ul>${itemsHTML}</ul>`;
    contenedor.hidden = false;
}

// Un solo botón rojo a la vez: el del aviso que se ve o, si no hay ninguno, el de abrir o cerrar el día
function mostrarUnBoton() {
    const visible = AVISOS.find((nombre) => !$(nombre).hidden);
    for (const nombre of AVISOS) $(BOTON_DEL_AVISO[nombre]).hidden = nombre !== visible;
    $('btn-dia').hidden = Boolean(visible);
}

// En una pantalla baja, lo que acaba de salir y su botón quedarían fuera de la vista: primero se trae el botón y
// después el mensaje, que es lo que hay que leer si no entran los dos.
function traerALaVista(mensaje, botones = 'botones-dia') {
    $(botones).scrollIntoView({ block: 'nearest' });
    $(mensaje).scrollIntoView({ block: 'nearest' });
}

function alternarAviso(nombre, visible) {
    $(nombre).hidden = !visible;
    mostrarUnBoton();
    if (visible) traerALaVista(nombre);
}

// Un aviso del servidor: qué pasa, la lista y qué se puede hacer. El servidor manda uno por vez. Vacío, lo oculta.
function mostrarAviso(nombre, [titulo, salida], filas) {
    const encabezado = document.createElement('strong');
    encabezado.textContent = titulo;
    const lista = document.createElement('ul');
    for (const fila of filas) {
        const li = document.createElement('li');
        li.textContent = fila;
        lista.append(li);
    }
    const texto = document.createElement('p');
    texto.textContent = salida;
    $(nombre).replaceChildren(encabezado, lista, texto);
    alternarAviso(nombre, filas.length > 0);
}

// RF-43 (#331): las llegadas sin confirmar. Se confirman en Asistencia, o se cierra igual.
function mostrarSinConfirmar(asistencias = []) {
    mostrarAviso(
        'sin-confirmar',
        [
            'Hay llegadas sin confirmar',
            'Confírmalas en Asistencia o cierra así: el administrador las verá sin confirmar.'
        ],
        asistencias.map(textoSinConfirmar)
    );
}

// RF-64 (#346): la comida sin entregar, también de mesas que ya pagaron
function mostrarSinEntregar(comida = []) {
    mostrarAviso('sin-entregar', textosSinEntregar(comida), comida.map(textoSinEntregar));
}

// RF-23 (#65): lo contado no coincide. El servidor no dice cuánto falta o sobra: quien cierra cuenta otra vez
// y corrige el monto, o cierra con la diferencia. El resultado se ve con el día cerrado.
function mostrarNoCuadra(mensaje) {
    $('texto-no-cuadra').textContent = mensaje || '';
    alternarAviso('no-cuadra', Boolean(mensaje));
}

// Un mensaje en su lugar; vacío, lo oculta
function mostrarError(mensaje, id = 'error-dia') {
    $(id).textContent = mensaje || '';
    $(id).hidden = !mensaje;
}

// Lo que falló al enviar, junto a los botones de su formulario
function mostrarFalla(mensaje, id = 'error-dia', botones = 'botones-dia') {
    mostrarError(mensaje, id);
    traerALaVista(id, botones);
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
            li.textContent = `Reabierto por ${quien} a las ${horaLocal(r.reabierta_en)}: ${r.motivo}`;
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
    mostrarError('');
    mostrarError('', 'error-reabrir');
    mostrarOrdenesAbiertas([]);
    mostrarSinConfirmar([]);
    mostrarSinEntregar([]);
    mostrarNoCuadra('');
    avisos.olvidar();
    mostrarError('', 'faltas-dia');
    mostrarReaperturas(jornada?.reaperturas);
    mostrarError(abierta ? textoConteoAnterior(jornada?.reaperturas) : '', 'conteo-anterior');
    $('dia-monto').value = $('nota-arqueo').value = '';
    $('dia-contrasenia').value = '';
    $('reabrir-contrasenia').value = '';
    jornadaMostrada = jornada;

    const quien = (empleado) => (empleado ? ` por ${empleado.nombre}` : '');
    if (abierta) {
        $('titulo-estado').textContent = 'Cerrar el día';
        $('texto-estado').textContent =
            `${textoFecha(jornada.fecha)} · abierto desde las ${horaLocal(jornada.abierta_en)}${quien(jornada.abridor)}`;
        $('ayuda-monto').textContent = 'Cuenta los billetes y las monedas, y escribe el total.';
        $('btn-dia').textContent = 'Cerrar el día';
    } else {
        // Sin ningún día todavía, la pantalla es solo para abrir el primero
        $('titulo-estado').textContent = jornada ? 'El día está cerrado' : 'Abrir el día';
        $('texto-estado').textContent = jornada
            ? `${textoFecha(jornada.fecha)} · cerrado a las ${horaLocal(jornada.cerrada_en)}${quien(jornada.cerrador)}`
            : 'Todavía no se abrió ningún día.';
        $('ayuda-monto').textContent = 'Cuenta los billetes y las monedas, y escribe el total. Si no hay, escribe 0.';
        $('btn-dia').textContent = 'Abrir el día';
    }
    mostrarResumen(abierta ? null : jornada);
    $('titulo-form').hidden = abierta || !jornada;
    $('aviso-faltas').hidden = !abierta;
    $('btn-volver').hidden = !abierta;
    // Solo se reabre el último día cerrado: el que muestra esta pantalla (⚠ valor de prueba, P-09)
    $('reabrir').hidden = abierta || !jornada;
    $('form-dia').hidden = false;
}

async function cargarEstado() {
    const res = await authFetch('/jornadas/actual').catch(() => null);
    if (!res) {
        $('texto-estado').textContent = SIN_CONEXION;
        return;
    }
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
    if (e.submitter === $('btn-sin-entregar')) avisos.aceptarSinEntregar();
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
        mostrarFalla('Todavía hay operaciones hechas sin internet sin subir: espera a que se suban y vuelve a cerrar.');
        return;
    }

    const botones = [$('btn-dia'), ...Object.values(BOTON_DEL_AVISO).map($)];
    botones.forEach((boton) => (boton.disabled = true));
    // El que se ve queda "trabajando", y así ninguno parpadea como apagado mientras se guarda. No es siempre
    // el que se pulsó: con Enter y un aviso a la vista, el que envía es btn-dia, que está oculto.
    const pulsado = botones.find((boton) => !boton.hidden);
    pulsado.setAttribute('aria-busy', 'true');
    try {
        // Sin conexión, fetch falla en lugar de responder. Lo escrito y los avisos aceptados se conservan
        const res = await authFetch(ruta, { method: 'POST', body: JSON.stringify(datos) }).catch(() => null);
        if (!res) {
            mostrarFalla(SIN_CONEXION);
            return;
        }
        const cuerpo = await res.json().catch(() => ({}));
        if (!res.ok) {
            const noCuadra = cuerpo.codigo === 'ARQUEO_NO_CUADRA';
            mostrarNoCuadra(noCuadra && cuerpo.message);
            mostrarOrdenesAbiertas(cuerpo.ordenesAbiertas);
            mostrarSinConfirmar(cuerpo.asistenciasSinConfirmar);
            mostrarSinEntregar(cuerpo.comidaSinEntregar);
            if (!cuerpo.asistenciasSinConfirmar && !cuerpo.comidaSinEntregar && !noCuadra) {
                mostrarFalla(cuerpo.message || 'No se pudo completar la operación.');
            }
            return;
        }
        if (abrir) {
            window.location.href = 'index.html';
            return;
        }
        pintar({ abierta: false, jornada: cuerpo.jornada });
        mostrarError(textoFaltas(cuerpo.faltas), 'faltas-dia');
        // El botón que se pulsó ya no está: el foco va al título y el resultado se lee desde arriba
        $('titulo-estado').focus();
    } finally {
        botones.forEach((boton) => (boton.disabled = false));
        pulsado.removeAttribute('aria-busy');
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
    $('btn-reabrir').setAttribute('aria-busy', 'true');
    try {
        const res = await authFetch(`/jornadas/${jornadaMostrada.id}/reabrir`, {
            method: 'POST',
            body: JSON.stringify(datos)
        }).catch(() => null);
        if (!res) {
            mostrarFalla(SIN_CONEXION, 'error-reabrir', 'btn-reabrir');
            return;
        }
        const cuerpo = await res.json().catch(() => ({}));
        if (!res.ok) {
            mostrarFalla(cuerpo.message || 'No se pudo reabrir el día.', 'error-reabrir', 'btn-reabrir');
            return;
        }
        window.location.href = 'index.html';
    } finally {
        $('btn-reabrir').disabled = false;
        $('btn-reabrir').removeAttribute('aria-busy');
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
