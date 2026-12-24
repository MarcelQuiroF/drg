import { escaparHTML, horaLocal } from '../js/utils.js';
import { guardarToken, leerToken, pedirApi } from './api.js';
import { crearAvisos } from './avisos.js';
import { crearConsulta } from './consulta.js';
import {
    accionesDe,
    agruparComandas,
    crearAviso,
    esperaConsulta,
    ESTADOS,
    minutosEspera,
    pantallas,
    pasoDeshacer,
    ZONAS
} from './logica.js';
import { crearMesero } from './mesero.js';
import { esMesero, esperaMesero } from './meseroLogica.js';
import { crearSonidoListos } from './sonidoListos.js';

const ingreso = document.getElementById('ingreso');
const salir = document.getElementById('salir');
const estado = document.getElementById('estado');
const aviso = document.getElementById('aviso');
const mostrarAviso = crearAviso((mensaje) => (aviso.textContent = mensaje));
const reintentar = document.getElementById('reintentar');
const zonas = document.getElementById('zonas');
const tablero = document.getElementById('tablero');
const tituloZona = document.getElementById('tituloZona');
const tarjetas = document.getElementById('tarjetas');
const actualizar = document.getElementById('actualizar');
const meseroRaiz = document.getElementById('mesero');
const avisoListos = document.getElementById('avisoListos');
const mostrarAvisoListos = crearAviso((mensaje) => (avisoListos.textContent = mensaje));
const sonidoListos = crearSonidoListos();
const cabecera = document.querySelector('.pedidosCabecera');
const principal = document.querySelector('.pedidosPrincipal');
// Avisos de "Listo" con la app minimizada (#386)
const avisos = crearAvisos({
    pedir: (ruta, datos) => pedirApi(ruta, { token: sesion?.token, datos }),
    alCambiar: () => mostrar()
});
for (const gesto of ['pointerdown', 'keydown', 'touchend']) {
    document.addEventListener(gesto, sonidoListos.habilitar, { capture: true, passive: true });
}
const botonIngreso = ingreso.querySelector('button');
const contrasenia = document.getElementById('contrasenia');

let sesion;
let tarjetasAnterioresHTML;
const consulta = crearConsulta(consultar, () =>
    sesion?.zona === 'MESAS'
        ? esperaMesero(sesion.abierto === false, sesion.fallosDeRed)
        : esperaConsulta(sesion?.abierto === false, sesion?.fallosDeRed)
);
const TITULOS = { MESAS: 'Mesas', ...ZONAS };
const mesero = crearMesero({
    raiz: meseroRaiz,
    pestanas: document.getElementById('pestanas'),
    dialogo: document.getElementById('dialogoDescuento'),
    hoja: document.getElementById('dialogoLinea'),
    almacen: sessionStorage,
    sesion: () => sesion,
    pausar: () => consulta.pausar(),
    reanudar: (retardo) => reanudarConsulta(retardo),
    redibujar: () => mostrar(),
    avisar: (mensaje, duracion) => mostrarAviso(mensaje, duracion),
    avisarListos: (mensaje) => {
        mostrarAvisoListos(mensaje, 10_000);
        sonidoListos.sonar();
        navigator.vibrate?.([200, 100, 200]);
        // Ya se ve en la app: sobra en la bandeja del celular
        avisos.limpiar();
    },
    manejarError: (error, actual) => manejarError(error, actual),
    pedirApi,
    avisosCelular: () => avisos.estado(),
    cambiarAvisos,
    hayVersion: () => Boolean(trabajadorEnEspera),
    actualizarVersion,
    elegirZona,
    salir: salirDeLaCuenta
});

function reanudarConsulta(retardo) {
    if (!document.hidden && sesion && !sesion.moviendo && !sesion.mesero?.ocupado) consulta.reanudar(retardo);
}

function lineaHTML(linea) {
    const desactivadoHTML = sesion.bloqueada || sesion.moviendo ? 'disabled' : '';
    const contadoresHTML = Object.entries(ESTADOS)
        .map(([clave, texto]) => `<div><dt>${escaparHTML(texto)}</dt><dd>${escaparHTML(linea[clave])}</dd></div>`)
        .join('');
    const comentarioHTML = linea.comentario
        ? `<p class="pedidosComentario"><strong>Comentario</strong> ${escaparHTML(linea.comentario)}</p>`
        : '';
    const botonesHTML = accionesDe(linea, sesion.deshacer.get(linea.id))
        .map(({ texto, desde, hacia, cantidad }) => {
            const clase = texto === 'Deshacer' ? 'btn-secondary' : 'btn-primary';
            return `<button type="button" class="${escaparHTML(clase)}" data-id="${Number(linea.id)}"
                data-desde="${escaparHTML(desde)}" data-hacia="${escaparHTML(hacia)}"
                ${desactivadoHTML}>${escaparHTML(texto)} ·
                ${escaparHTML(cantidad)} ${escaparHTML(ESTADOS[desde.toLowerCase()])}</button>`;
        })
        .join('');
    const contenidoHTML = `<div class="pedidosLinea">
        <h4>${escaparHTML(linea.producto.nombre)}</h4>
        ${comentarioHTML}
        <dl class="pedidosContadores">${contadoresHTML}</dl>
        <div class="pedidosAcciones">${botonesHTML}</div>
    </div>`;
    return contenidoHTML;
}

function dibujarTarjetas() {
    const contenidoHTML = agruparComandas(sesion.lineas)
        .map(({ mesa, hora, pagada, lineas }) => {
            const nombreMesa = mesa?.nombre || (mesa?.numero != null ? `Mesa ${Number(mesa.numero)}` : 'Sin mesa');
            const pagadaHTML = pagada ? ' · Pagada' : '';
            const lineasHTML = lineas.map(lineaHTML).join('');
            return `<article class="pedidosTarjeta">
                <header>
                    <h3>${escaparHTML(nombreMesa)}${pagadaHTML}</h3>
                    <p>${escaparHTML(horaLocal(hora))} · ${escaparHTML(minutosEspera(hora))} min de espera</p>
                </header>
                ${lineasHTML}
            </article>`;
        })
        .join('');
    if (contenidoHTML === tarjetasAnterioresHTML) return;
    const foco = tarjetas.contains(document.activeElement) ? document.activeElement.dataset : null;
    tarjetas.innerHTML = contenidoHTML;
    tarjetasAnterioresHTML = contenidoHTML;
    if (foco) {
        [...tarjetas.querySelectorAll('button')]
            .find(
                ({ dataset }) => dataset.id === foco.id && dataset.desde === foco.desde && dataset.hacia === foco.hacia
            )
            ?.focus();
    }
}

function mostrar() {
    ingreso.hidden = Boolean(sesion);
    salir.hidden = !sesion;
    const cerrado = sesion?.abierto === false;
    reintentar.hidden = !sesion || (!cerrado && !sesion.error);
    const enMesas = sesion?.zona === 'MESAS';
    // En las pantallas del mesero, salir, cambiar de pantalla y actualizar están en su pestaña Cuenta (#405)
    const enMesero = Boolean(sesion?.abierto && enMesas);
    cabecera.hidden = enMesero;
    principal.classList.toggle('conMesero', enMesero);
    actualizar.hidden = cerrado || enMesero || !trabajadorEnEspera;
    tablero.hidden = !sesion?.abierto || !sesion.zonas?.length || enMesas;
    meseroRaiz.hidden = !enMesero;
    if (!sesion) {
        estado.textContent = '';
        tarjetas.replaceChildren();
        tarjetasAnterioresHTML = undefined;
        mesero.limpiar();
        return;
    }
    const sinPantalla = sesion.abierto && sesion.zonas?.length === 0;
    let mensaje = '';
    if (cerrado) {
        mensaje =
            'El día está cerrado. Para registrar pedidos, el cajero o el administrador tiene que abrir el día en la caja';
        if (sesion.error) mensaje += `. ${sesion.error}`;
    } else if (sesion.error) mensaje = sesion.error;
    else if (!sesion.abierto || (sesion.zona && !sesion.cargada)) mensaje = 'Consultando pedidos…';
    else if (sinPantalla) mensaje = 'Tu cuenta no tiene una pantalla de pedidos asignada.';
    if (sesion.zona && sesion.cargada && !sesion.lineas.length && !mensaje && !tablero.hidden && !enMesas) {
        mensaje = 'No hay pedidos por entregar en esta zona.';
    }
    if (estado.textContent !== mensaje) estado.textContent = mensaje;
    const opciones = sesion.zonas ?? [];
    zonas.hidden = !sesion.abierto || opciones.length < 2 || enMesero;
    for (const boton of zonas.querySelectorAll('button')) {
        boton.hidden = !opciones.includes(boton.dataset.zona);
        boton.setAttribute('aria-pressed', String(boton.dataset.zona === sesion.zona));
    }
    if (enMesero) {
        mesero.dibujar(sesion);
        return;
    }
    if (tablero.hidden) {
        tarjetas.replaceChildren();
        tarjetasAnterioresHTML = undefined;
        mesero.ocultar(sesion);
        return;
    }
    tituloZona.textContent = TITULOS[sesion.zona] ?? 'Elige una pantalla';
    dibujarTarjetas();
}

function iniciarSesion(token) {
    sesion = { token, lineas: [], deshacer: new Map(), bloqueada: true, fallosDeRed: 0 };
    mesero.iniciar(sesion);
    mostrar();
    reanudarConsulta();
}

function cerrarSesion(motivo = '') {
    consulta.pausar();
    guardarToken(null);
    // Con "Cerrar sesión" el carrito de la mesa no pasa al siguiente empleado del celular.
    if (!motivo) {
        mesero.cerrarSesion();
        avisos.olvidar();
    }
    sesion = null;
    mostrarAviso(motivo);
    mostrar();
    document.getElementById('ci').focus();
}

function cerrarDia(actual) {
    actual.abierto = false;
    actual.lineas = [];
    actual.cargada = false;
    actual.bloqueada = true;
    actual.deshacer.clear();
    mostrarAviso('');
    mesero.ocultar(actual);
}

async function consultar(signal) {
    const actual = sesion;
    const pedir = (ruta) => pedirApi(ruta, { token: actual.token, signal });
    const vigente = () => !signal.aborted && sesion === actual;
    try {
        if (!actual.zonas) {
            const { empleado, permisos } = await pedir('/empleados/perfil');
            if (!vigente()) return;
            if (empleado.alcance !== 'pedidos') {
                cerrarSesion('Vuelve a iniciar sesión en Pedidos.');
                return;
            }
            actual.empleado = empleado;
            actual.zonas = [...(esMesero(permisos) ? ['MESAS'] : []), ...pantallas(permisos, empleado.rol)];
            if (actual.zonas.length === 1) actual.zona = actual.zonas[0];
            // Sin await: la pantalla de mesas no espera a los avisos
            if (actual.zonas.includes('MESAS')) avisos.preparar();
        }
        let abierto = actual.abierto;
        if (!abierto || !actual.zona) {
            ({ abierto } = await pedir('/jornadas/estado'));
            if (!vigente()) return;
        }
        if (abierto && actual.zona === 'MESAS') {
            abierto = await mesero.consultar(actual, pedir, vigente);
            if (!vigente()) return;
            actual.cargada = abierto && actual.mesero.cargada === actual.mesero.pantalla;
        } else if (abierto && actual.zona) {
            const resultado = await pedir(`/comandas?zona=${actual.zona}`);
            if (!vigente()) return;
            abierto = resultado.dia_abierto;
            actual.lineas = resultado.comandas.filter(({ producto }) => producto.zona === actual.zona);
            actual.cargada = abierto;
        }
        actual.abierto = abierto;
        actual.bloqueada = !abierto;
        actual.error = '';
        actual.fallosDeRed = 0;
        if (!abierto) cerrarDia(actual);
    } catch (error) {
        if (!vigente()) return;
        if (error.sinConexion) actual.fallosDeRed++;
        else actual.fallosDeRed = 0;
        manejarError(error, actual);
    }
    if (vigente()) mostrar();
}

function manejarError(error, actual) {
    if (error.estado === 401) cerrarSesion(error.message);
    else if (error.estado === 409 && error.codigo === 'DIA_CERRADO') cerrarDia(actual);
    else {
        actual.bloqueada = true;
        actual.error = error.message;
    }
}

ingreso.addEventListener('submit', async (evento) => {
    evento.preventDefault();
    if (botonIngreso.disabled || sesion) return;
    botonIngreso.disabled = true;
    mostrarAviso('');
    try {
        const { token } = await pedirApi('/auth/login', {
            datos: {
                ci: document.getElementById('ci').value.trim(),
                contrasenia: contrasenia.value,
                aplicacion: 'pedidos'
            }
        });
        guardarToken(token);
        iniciarSesion(token);
    } catch (error) {
        mostrarAviso(error.message);
    } finally {
        contrasenia.value = '';
        botonIngreso.disabled = false;
    }
});

function salirDeLaCuenta() {
    // El servidor cierra la sesión (#191). No se espera: el celular vuelve al ingreso enseguida, y si no hay
    // conexión el token vale hasta que vence.
    if (sesion) pedirApi('/auth/logout', { token: sesion.token, metodo: 'POST' }).catch(() => {});
    cerrarSesion();
}
salir.addEventListener('click', salirDeLaCuenta);
reintentar.addEventListener('click', () => reanudarConsulta());

let cambiandoAvisos = false;
async function cambiarAvisos() {
    if (cambiandoAvisos) return;
    cambiandoAvisos = true;
    // Sin ninguna espera antes: iPhone solo acepta pedir el permiso como respuesta directa a un toque
    const resultado = await (avisos.estado() === 'activo' ? avisos.desactivar() : avisos.activar());
    cambiandoAvisos = false;
    if (resultado) mostrarAviso(resultado, 8000);
}

function elegirZona(zona) {
    if (!sesion?.abierto || !sesion.zonas.includes(zona) || sesion.zona === zona) return;
    consulta.pausar();
    sesion = { ...sesion, zona, lineas: [], deshacer: new Map(), cargada: false, bloqueada: true, moviendo: false };
    mesero.ocultar(sesion);
    // Al volver de cocina se empieza por lo que hay que entregar, no por la pestaña Cuenta donde se cambió
    sesion.mesero.pantalla = 'entregar';
    mostrarAvisoListos('');
    mostrarAviso('');
    mostrar();
    reanudarConsulta();
}
zonas.addEventListener('click', (evento) => {
    const zona = evento.target.closest('button')?.dataset.zona;
    if (zona) elegirZona(zona);
});

tarjetas.addEventListener('click', async (evento) => {
    const boton = evento.target.closest('button');
    if (!boton || evento.detail > 1 || !sesion?.abierto || sesion.bloqueada || sesion.moviendo || boton.disabled)
        return;

    const actual = sesion;
    const { id, desde, hacia } = boton.dataset;
    const linea = actual.lineas.find((item) => item.id === Number(id));
    if (!linea) return;
    const accion = accionesDe(linea, actual.deshacer.get(linea.id)).find(
        (paso) => paso.desde === desde && paso.hacia === hacia
    );
    if (!accion) return;

    consulta.pausar();
    actual.moviendo = true;
    actual.bloqueada = true;
    actual.deshacer.delete(linea.id);
    mostrarAviso('');
    mostrar();
    try {
        const { comanda } = await pedirApi(`/comandas/${linea.id}/preparar`, {
            token: actual.token,
            datos: { desde, hacia, cantidad: accion.cantidad }
        });
        if (sesion !== actual) return;
        actual.lineas = actual.lineas.map((item) => (item.id === linea.id ? comanda : item));
        if (accion.texto !== 'Deshacer') {
            const paso = pasoDeshacer(accion, Date.now() + 5000);
            actual.deshacer.set(linea.id, paso);
            setTimeout(() => {
                if (sesion !== actual || actual.deshacer.get(linea.id) !== paso) return;
                actual.deshacer.delete(linea.id);
                mostrar();
            }, 5000);
        }
    } catch (error) {
        if (sesion !== actual) return;
        if (error.estado === 404 || (error.estado === 409 && error.codigo === 'COMANDA_CAMBIO')) {
            mostrarAviso('La comanda cambió o ya no existe.', 5000);
        } else manejarError(error, actual);
    } finally {
        if (sesion === actual) {
            actual.moviendo = false;
            mostrar();
            reanudarConsulta();
        }
    }
});

document.addEventListener('visibilitychange', () => {
    if (document.hidden) consulta.pausar();
    else {
        sonidoListos.reanudar();
        avisos.limpiar();
        reanudarConsulta();
    }
});

window.addEventListener('offline', () => {
    if (!sesion) return;
    consulta.pausar();
    sesion.error = 'Sin conexión';
    sesion.bloqueada = true;
    sesion.fallosDeRed ||= 1;
    mostrar();
    reanudarConsulta(esperaConsulta(false, sesion.fallosDeRed));
});

let trabajadorEnEspera;
let recargar = false;
function actualizarVersion() {
    recargar = true;
    trabajadorEnEspera?.postMessage('ACTUALIZAR');
}
if ('serviceWorker' in navigator) {
    navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (recargar) location.reload();
    });
    actualizar.addEventListener('click', actualizarVersion);
    navigator.serviceWorker
        .register('/pedidos/sw.js', { scope: '/pedidos/' })
        .then((registro) => {
            function avisarActualizacion() {
                // En la primera instalación no hay una versión anterior.
                if (!registro.active || !registro.waiting) return;
                trabajadorEnEspera = registro.waiting;
                mostrar();
            }
            avisarActualizacion();
            registro.addEventListener('updatefound', () => {
                registro.installing?.addEventListener('statechange', avisarActualizacion);
            });
        })
        .catch(() => {
            // Desde HTTP fuera de localhost la pantalla funciona sin instalación.
        });
}

const token = leerToken();
if (token) iniciarSesion(token);
else mostrar();
