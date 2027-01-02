import {
    armarVista,
    consultaInicial,
    consultarPuntos,
    NOMBRE_PUNTOS,
    telefonoParaGuardar,
    textoDelPie,
    unidadDePuntos
} from './logica.js';
import { leerCelular } from './telefono.js';

const formulario = document.querySelector('#consulta');
const campo = document.querySelector('#telefono');
const botonConsultar = document.querySelector('#consultar');
const estado = document.querySelector('#estado');
const saldo = document.querySelector('#saldo');
const cantidad = document.querySelector('#cantidad');
const accionesSaldo = document.querySelector('#acciones-saldo');
const recordar = document.querySelector('#recordar');
const etiquetaRecordar = document.querySelector('.recordar');
const pie = document.querySelector('footer');
const claveTelefono = 'drg.puntos.telefono';

let telefonoConsultado;
let consultando = false;
let reintentarDesde = 0;
let temporizador;

document.querySelector('#nombre-puntos').textContent = NOMBRE_PUNTOS;
document.querySelector('#unidad').textContent = NOMBRE_PUNTOS;
botonConsultar.textContent = `Ver mis ${NOMBRE_PUNTOS}`;

function guardarPreferencia(telefono) {
    recordar.checked = telefono !== null;
    try {
        if (recordar.checked) localStorage.setItem(claveTelefono, telefono);
        else localStorage.removeItem(claveTelefono);
    } catch {
        recordar.checked = false;
    }
}

function actualizarBoton() {
    clearTimeout(temporizador);
    const espera = reintentarDesde - Date.now();
    botonConsultar.disabled = consultando || espera > 0;
    if (espera > 0) temporizador = setTimeout(actualizarBoton, Math.min(espera, 2147483647));
}

function mostrarVista(vista) {
    estado.textContent = vista.mensaje ?? '';
    estado.hidden = !vista.mensaje;
    if (vista.invalido) campo.setAttribute('aria-invalid', 'true');
    else campo.removeAttribute('aria-invalid');
    if (vista.invalido) campo.focus();

    if (vista.espera !== undefined) {
        reintentarDesde = Date.now() + vista.espera * 1000;
    }
    if (vista.puntos !== undefined) {
        formulario.hidden = true;
        saldo.hidden = false;
        cantidad.textContent = String(vista.puntos);
        document.querySelector('#unidad').textContent = unidadDePuntos(vista.puntos);
        accionesSaldo.hidden = false;
        etiquetaRecordar.hidden = false;
        pie.textContent = textoDelPie(true);
        recordar.focus();
    }
}

formulario.addEventListener('submit', async (evento) => {
    evento.preventDefault();
    if (consultando || Date.now() < reintentarDesde) return;

    const telefono = leerCelular(campo.value);
    if (telefono === null) {
        mostrarVista(armarVista({ estado: 400 }));
        return;
    }

    consultando = true;
    accionesSaldo.hidden = true;
    campo.readOnly = true;
    actualizarBoton();
    mostrarVista({ mensaje: 'Consultando…' });

    const vista = await consultarPuntos(telefono);
    if (vista.puntos !== undefined) {
        telefonoConsultado = telefono;
        guardarPreferencia(telefonoParaGuardar(telefono));
    } else if (telefonoConsultado) {
        accionesSaldo.hidden = false;
    }
    consultando = false;
    campo.readOnly = false;
    mostrarVista(vista);
    actualizarBoton();
});

recordar.addEventListener('change', () =>
    guardarPreferencia(telefonoParaGuardar(telefonoConsultado, recordar.checked))
);
campo.addEventListener('input', () => campo.removeAttribute('aria-invalid'));
document.querySelector('#otra-consulta').addEventListener('click', () => {
    guardarPreferencia(null);
    telefonoConsultado = null;
    etiquetaRecordar.hidden = true;
    if (Date.now() >= reintentarDesde) mostrarVista({});
    saldo.hidden = true;
    cantidad.textContent = '';
    accionesSaldo.hidden = true;
    formulario.hidden = false;
    pie.textContent = textoDelPie(false);
    campo.value = '';
    campo.focus();
});

actualizarBoton();

let guardado;
try {
    guardado = localStorage.getItem(claveTelefono);
} catch {
    // La consulta funciona aunque el navegador bloquee el almacenamiento.
}
const inicio = consultaInicial(guardado);
if (inicio.consultar) {
    campo.value = inicio.telefono;
    telefonoConsultado = inicio.telefono;
    formulario.requestSubmit();
}

const instalacion = document.querySelector('#instalacion');
const botonInstalar = document.querySelector('#instalar');
const instruccionesIos = document.querySelector('#instrucciones-ios');
const modoInstalado = matchMedia('(display-mode: standalone)');
const esIos =
    /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
let solicitudInstalacion;
let instalada = false;

function mostrarInstalacion() {
    const puedeInstalar = !instalada && !modoInstalado.matches && !navigator.standalone;
    botonInstalar.hidden = !puedeInstalar || !solicitudInstalacion;
    instruccionesIos.hidden = !puedeInstalar || !esIos || Boolean(solicitudInstalacion);
    instalacion.hidden = botonInstalar.hidden && instruccionesIos.hidden;
}

window.addEventListener('beforeinstallprompt', (evento) => {
    evento.preventDefault();
    solicitudInstalacion = evento;
    mostrarInstalacion();
});

botonInstalar.addEventListener('click', async () => {
    const solicitud = solicitudInstalacion;
    if (!solicitud) return;
    solicitudInstalacion = null;
    mostrarInstalacion();
    try {
        const { outcome } = await solicitud.prompt();
        instalada = outcome === 'accepted';
        mostrarInstalacion();
    } catch {
        // El navegador puede invalidar el diálogo antes de abrirlo.
    }
});

window.addEventListener('appinstalled', () => {
    instalada = true;
    solicitudInstalacion = null;
    mostrarInstalacion();
});

modoInstalado.addEventListener('change', mostrarInstalacion);
mostrarInstalacion();

if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js', { scope: './', updateViaCache: 'none' }).catch(() => {
        // La consulta sigue disponible en línea si el navegador impide registrar el worker.
    });
}
