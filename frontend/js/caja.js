import { consultaFoto } from './consultaCaja.js';
import { authFetch, getToken } from './api.js';
import { crearActualizador, desfase, sinServidor } from './fotoCaja.js';
import { guardarFoto, confirmarSubida, leerCaja } from './almacenCaja.js';
import { actualizarMapa, subirCola } from './colaCaja.js';
import { abrirModo } from './modules/sinInternet.js';
import { generarClave } from './puntos.js';
import { prepararDialogo } from './modules/dialogo.js';
import { quitarResueltas, sumarPorRevisar, textoCambios, textoDatos, textoPorRevisar } from './textosCaja.js';

const marca = 'drg-caja';
const habilitada = () => localStorage.getItem(marca) === 'si' && Boolean(getToken());
const estado = document.createElement('aside');
estado.className = 'estado-caja';
estado.hidden = true;
const hora = document.createElement('span');
const aviso = document.createElement('span');
const error = document.createElement('span');
const pendientes = document.createElement('span');
const conexion = document.createElement('strong');
const entrar = document.createElement('button');
entrar.type = 'button';
entrar.hidden = true;
const conflictos = document.createElement('span');
conflictos.className = 'estado-caja-revisar';
const entendido = document.createElement('button');
entendido.type = 'button';
entendido.textContent = 'Entendido';
entendido.hidden = true;
estado.append(hora, aviso, error, conflictos, entendido, conexion, pendientes, entrar);
document.body.append(estado);
// La franja no va encima de la pantalla: cada una le deja su alto libre abajo (--alto-franja, variables.css), y así no
// tapa ningún botón, tenga los avisos que tenga
new ResizeObserver(() => {
    document.documentElement.style.setProperty('--alto-franja', `${estado.offsetHeight}px`);
}).observe(estado);

const POR_REVISAR = 'caja-conflictos'; // las órdenes en conflicto que nadie marcó con "Entendido"
const fecha = (foto) => textoDatos(foto.hora_servidor);
const sinAlmacen = () => {
    error.textContent = 'No se pudieron leer los datos guardados en este navegador.';
};

let corte = false;
let sinSubir = 0;
let trabajando = false; // las pantallas del modo sin internet están abiertas
function pintarEstado() {
    conexion.textContent = corte ? 'Sin conexión' : '';
    pendientes.textContent = textoCambios(sinSubir);
    entrar.hidden = trabajando || (!corte && sinSubir === 0);
    entrar.textContent = corte ? 'Trabajar sin internet' : 'Ver';
    entrar.classList.toggle('principal', corte);
    conflictos.textContent = textoPorRevisar(localStorage.getItem(POR_REVISAR));
    entendido.hidden = conflictos.textContent === '';
}
entendido.addEventListener('click', () => {
    localStorage.removeItem(POR_REVISAR);
    pintarEstado();
});

async function contarPendientes() {
    try {
        sinSubir = (await leerCaja()).cola.length;
    } catch {
        sinAlmacen();
    }
    pintarEstado();
    window.dispatchEvent(new Event('caja-cambio'));
}

entrar.addEventListener('click', async () => {
    if (!habilitada()) return;
    try {
        const { registro } = await leerCaja();
        // Sin foto o sin un día abierto no se toman órdenes: queda la consulta
        if (registro?.foto.jornada) {
            trabajando = true;
            pintarEstado();
            abrirModo({
                alCambiar: () => void contarPendientes().then(actualizar),
                alCerrar() {
                    trabajando = false;
                    pintarEstado();
                }
            });
            return;
        }
        const dialogo = document.createElement('dialog');
        dialogo.className = 'ventana foto-caja';
        const cabecera = document.createElement('header');
        cabecera.className = 'ventana-cabecera';
        const titulo = document.createElement('h2');
        titulo.textContent = registro ? fecha(registro.foto) : 'Todavía no hay datos guardados';
        dialogo.ariaLabel = titulo.textContent;
        const cerrar = document.createElement('button');
        cerrar.type = 'button';
        cerrar.className = 'ventana-cerrar boton-plano';
        cerrar.dataset.cerrar = '';
        cerrar.ariaLabel = 'Cerrar';
        cerrar.textContent = '×';
        cabecera.append(titulo, cerrar);
        const cuerpo = document.createElement('div');
        cuerpo.className = 'ventana-cuerpo';
        dialogo.append(cabecera, cuerpo);
        prepararDialogo(dialogo).addEventListener('close', () => dialogo.remove());
        const explica = document.createElement('p');
        explica.textContent = registro
            ? 'Solo para mirar: a esa hora el día no estaba abierto, y sin internet no se puede abrir.'
            : 'Se guardan solos cuando la caja está abierta y hay internet.';
        cuerpo.append(explica);
        if (registro) {
            for (const { titulo, filas } of consultaFoto(registro.foto)) {
                const grupo = document.createElement('details');
                const resumen = document.createElement('summary');
                resumen.textContent = titulo;
                const datos = document.createElement('ul');
                for (const texto of filas) {
                    const fila = document.createElement('li');
                    fila.textContent = texto;
                    datos.append(fila);
                }
                grupo.append(resumen, datos);
                cuerpo.append(grupo);
            }
        }
        document.body.append(dialogo);
        dialogo.showModal();
    } catch {
        sinAlmacen();
    }
});

let comprobando = false;
let revision = 0;
async function comprobar() {
    if (!habilitada() || comprobando) return;
    comprobando = true;
    const anterior = revision;
    const cortado = await sinServidor(fetch);
    if (anterior === revision) corte = cortado;
    pintarEstado();
    comprobando = false;
}

function hayServidor() {
    revision++;
    corte = false;
    pintarEstado();
}

// Primero se sube la cola (#312): la foto nueva tiene que traer ya lo que se hizo sin internet
async function subirPendientes() {
    const { cola, mapa } = await leerCaja();
    if (cola.length === 0) return null;
    const subida = await subirCola(
        cola,
        async (lote) => {
            const respuesta = await authFetch('/sin-conexion/lotes', {
                method: 'POST',
                body: JSON.stringify(lote),
                avisarSinPermiso: false,
                signal: AbortSignal.timeout(30000)
            });
            const cuerpo = await respuesta.json().catch(() => ({}));
            return { ok: respuesta.ok, status: respuesta.status, cuerpo };
        },
        generarClave
    );
    error.textContent = subida.error ? `No se pudo subir: ${subida.error}` : '';
    return { ...subida, mapa };
}

const actualizar = crearActualizador({
    habilitada,
    async pedir() {
        const subida = await subirPendientes();
        // Si el servidor no aceptó nada, la foto se queda como estaba
        if (subida?.error && subida.claves.length === 0) return null;
        const inicio = Date.now();
        const respuesta = await authFetch('/sin-conexion/foto', {
            avisarSinPermiso: false,
            cache: 'no-store',
            signal: AbortSignal.timeout(10000)
        });
        const desfaseMs = desfase(respuesta.headers.get('Date'), inicio, Date.now());
        if (respuesta.status === 403) {
            hayServidor();
            error.textContent = 'Tu rol no puede guardar los datos para trabajar sin internet.';
            return null;
        }
        if (!respuesta.ok) throw new Error();
        const foto = await respuesta.json();
        if (!Number.isFinite(Date.parse(foto.hora_servidor))) throw new Error();
        hayServidor();
        return { registro: { foto, desfaseMs }, subida };
    },
    async guardar({ registro, subida }) {
        try {
            if (subida) {
                const mapa = actualizarMapa(subida.mapa, subida.operaciones, registro.foto);
                await confirmarSubida({ claves: subida.claves, registro, mapa });
                const porRevisar = sumarPorRevisar(localStorage.getItem(POR_REVISAR), subida.operaciones);
                if (porRevisar) localStorage.setItem(POR_REVISAR, porRevisar);
            } else if (!(await guardarFoto(registro))) return;
            // #552: lo que el administrador ya resolvió deja de avisarse
            const quedan = quitarResueltas(localStorage.getItem(POR_REVISAR), registro.foto.ordenes_en_conflicto);
            if (quedan) localStorage.setItem(POR_REVISAR, quedan);
            else localStorage.removeItem(POR_REVISAR);
            hora.textContent = fecha(registro.foto);
            if (!subida?.error) error.textContent = '';
            await contarPendientes();
        } catch {
            sinAlmacen();
        }
    },
    async fallo() {
        await comprobar();
        await contarPendientes();
        if (sinSubir && !corte) error.textContent = 'Todavía no se pudo subir lo hecho sin internet.';
    }
});

async function iniciar() {
    estado.hidden = false;
    hora.textContent = 'Todavía no hay datos guardados';
    try {
        const { registro } = await leerCaja();
        if (registro) hora.textContent = fecha(registro.foto);
    } catch {
        sinAlmacen();
    }
    await contarPendientes();
    window.addEventListener('online', actualizar);
    window.addEventListener('fallo-api', comprobar);
    window.addEventListener('accion-api', actualizar);
    setInterval(actualizar, 30000);
    void actualizar();
    try {
        const registro = await navigator.serviceWorker.register('/html/sw.js', {
            scope: '/html/',
            updateViaCache: 'none'
        });
        const instalando = registro.installing;
        instalando?.addEventListener('statechange', () => {
            if (instalando.state === 'redundant' && !registro.active)
                aviso.append(' Falló la instalación sin internet.');
        });
    } catch {
        aviso.textContent = 'No se pudo instalar la caja sin internet.';
    }
    if (localStorage.getItem('caja-persistente') !== 'si') {
        aviso.append(' El navegador puede borrar los datos guardados.');
    }
}

// Va debajo de la cabecera y no dentro del botón: es una frase larga
function avisarAlMarcar(boton, texto) {
    const cabecera = boton.closest('header') ?? boton;
    let mensaje = document.getElementById('marcar-caja-aviso');
    if (!mensaje) {
        mensaje = document.createElement('p');
        mensaje.id = 'marcar-caja-aviso';
        mensaje.className = 'marcar-caja-aviso';
        mensaje.role = 'alert';
        cabecera.after(mensaje);
    }
    mensaje.textContent = texto;
}

document.addEventListener('click', async (evento) => {
    if (evento.target.id !== 'marcar-caja') return;
    const boton = evento.target;
    if (habilitada()) {
        boton.textContent = 'Este navegador ya es la caja';
        return;
    }
    if (!window.isSecureContext || !navigator.serviceWorker || !window.indexedDB) {
        avisarAlMarcar(
            boton,
            'Este navegador no puede trabajar sin internet. Ábrelo con https:// y fuera del modo privado.'
        );
        return;
    }
    boton.disabled = true;
    try {
        const perfil = await authFetch('/empleados/perfil');
        if (!perfil.ok || (await perfil.json()).empleado.rol !== 'ADMIN') throw new Error();
        const persistente = await navigator.storage?.persist?.().catch(() => false);
        localStorage.setItem('caja-persistente', persistente ? 'si' : 'no');
        localStorage.setItem(marca, 'si');
        boton.textContent = 'Este navegador es la caja';
        await iniciar();
    } catch {
        boton.textContent = 'No se pudo marcar la caja. Reintentar';
        boton.disabled = false;
    }
});

if (habilitada()) void iniciar();
