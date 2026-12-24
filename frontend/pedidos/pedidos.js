import { guardarToken, leerToken, pedirApi } from './api.js';
import { crearAvisos } from './avisos.js';
import { crearConsulta } from './consulta.js';
import { crearCocina } from './cocina.js';
import { crearAviso, esperaConsulta, pantallas } from './logica.js';
import { crearMesero } from './mesero.js';
import { esMesero, esperaMesero } from './meseroLogica.js';
import { crearSonidoListos } from './sonidoListos.js';

const ingreso = document.getElementById('ingreso');
const salir = document.getElementById('salir');
const estado = document.getElementById('estado');
const aviso = document.getElementById('aviso');
const mostrarAviso = crearAviso((mensaje) => (aviso.textContent = mensaje));
const reintentar = document.getElementById('reintentar');
const eleccion = document.getElementById('eleccion');
const zonas = document.getElementById('zonas');
const actualizar = document.getElementById('actualizar');
const meseroRaiz = document.getElementById('mesero');
const cocinaRaiz = document.getElementById('cocina');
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
const consulta = crearConsulta(consultar, () =>
    sesion?.zona === 'MESAS'
        ? esperaMesero(sesion.abierto === false, sesion.fallosDeRed)
        : esperaConsulta(sesion?.abierto === false, sesion?.fallosDeRed)
);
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
const cocina = crearCocina({
    raiz: cocinaRaiz,
    pestanas: document.getElementById('pestanasCocina'),
    sesion: () => sesion,
    pausar: () => consulta.pausar(),
    reanudar: (retardo) => reanudarConsulta(retardo),
    redibujar: () => mostrar(),
    avisar: (mensaje, duracion) => mostrarAviso(mensaje, duracion),
    manejarError: (error, actual) => manejarError(error, actual),
    pedirApi,
    hayVersion: () => Boolean(trabajadorEnEspera),
    actualizarVersion,
    elegirZona,
    salir: salirDeLaCuenta
});

function reanudarConsulta(retardo) {
    if (!document.hidden && sesion && !sesion.cocina?.ocupado && !sesion.mesero?.ocupado) consulta.reanudar(retardo);
}

function mostrar() {
    ingreso.hidden = Boolean(sesion);
    salir.hidden = !sesion;
    const cerrado = sesion?.abierto === false;
    reintentar.hidden = !sesion || (!cerrado && !sesion.error);
    const abierto = Boolean(sesion?.abierto);
    const enMesero = abierto && sesion.zona === 'MESAS';
    const enCocina = abierto && Boolean(sesion.zona) && !enMesero;
    // Con una pantalla elegida, salir, cambiar de pantalla y actualizar están en su pestaña Cuenta (#405, #406)
    const conPestanas = enMesero || enCocina;
    cabecera.hidden = conPestanas;
    principal.classList.toggle('conPestanas', conPestanas);
    actualizar.hidden = cerrado || conPestanas || !trabajadorEnEspera;
    meseroRaiz.hidden = !enMesero;
    cocinaRaiz.hidden = !enCocina;
    if (!sesion) {
        estado.textContent = '';
        eleccion.hidden = true;
        mesero.limpiar();
        cocina.limpiar();
        return;
    }
    const opciones = sesion.zonas ?? [];
    let mensaje = '';
    if (cerrado) {
        mensaje =
            'El día está cerrado. Para registrar pedidos, el cajero o el administrador tiene que abrir el día en la caja';
        if (sesion.error) mensaje += `. ${sesion.error}`;
    } else if (sesion.error) mensaje = sesion.error;
    else if (!abierto || (sesion.zona && !sesion.cargada)) mensaje = 'Consultando pedidos…';
    else if (!opciones.length) mensaje = 'Tu cuenta no tiene una pantalla de pedidos asignada.';
    if (estado.textContent !== mensaje) estado.textContent = mensaje;
    // Quien puede usar más de una pantalla elige una al entrar; después la cambia en Cuenta
    eleccion.hidden = !abierto || conPestanas || opciones.length < 2;
    for (const boton of zonas.querySelectorAll('button')) boton.hidden = !opciones.includes(boton.dataset.zona);
    if (enMesero) mesero.dibujar(sesion);
    else mesero.ocultar(sesion);
    if (enCocina) cocina.dibujar(sesion);
    else cocina.ocultar(sesion);
}

function iniciarSesion(token) {
    sesion = { token, bloqueada: true, fallosDeRed: 0 };
    mesero.iniciar(sesion);
    cocina.iniciar(sesion);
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
    actual.cargada = false;
    actual.bloqueada = true;
    mostrarAviso('');
    mesero.ocultar(actual);
    cocina.ocultar(actual);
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
            abierto = await cocina.consultar(actual, pedir, vigente);
            if (!vigente()) return;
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
    // A mitad de un "Todo listo" no se cambia: la serie se cortaría con unas líneas marcadas y otras no
    if (!sesion?.abierto || !sesion.zonas.includes(zona) || sesion.zona === zona || sesion.cocina.ocupado) return;
    consulta.pausar();
    sesion = { ...sesion, zona, cargada: false, bloqueada: true };
    mesero.ocultar(sesion);
    cocina.limpiar();
    cocina.iniciar(sesion);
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
