import { consultaFoto } from './consultaCaja.js';
import { authFetch, getToken } from './api.js';
import { crearActualizador, desfase, sinServidor } from './fotoCaja.js';
import { guardarFoto, confirmarSubida, leerCaja } from './almacenCaja.js';
import { actualizarMapa, subirCola } from './colaCaja.js';
import { abrirModo } from './modules/sinInternet.js';
import { generarClave } from './puntos.js';
import { ZONA_HORARIA } from './utils.js';

const marca = 'drg-caja';
const habilitada = () => localStorage.getItem(marca) === 'si' && Boolean(getToken());
const estado = document.createElement('aside');
estado.className = 'estado-caja';
estado.hidden = true;
const hora = document.createElement('span');
const aviso = document.createElement('span');
const error = document.createElement('span');
const entrar = document.createElement('button');
entrar.type = 'button';
entrar.hidden = true;
const pendientes = document.createElement('span');
const conflictos = document.createElement('button');
conflictos.type = 'button';
conflictos.hidden = true;
estado.append(hora, aviso, error, pendientes, conflictos, entrar);
document.body.append(estado);

const fecha = (foto) => 'Foto del ' + new Date(foto.hora_servidor).toLocaleString('es-BO', { timeZone: ZONA_HORARIA });
const sinAlmacen = () => {
    error.textContent = 'No se pudo acceder a la foto local.';
};

let corte = false;
let sinSubir = 0;
function pintarEstado() {
    entrar.hidden = !corte && sinSubir === 0;
    entrar.textContent = corte ? 'Sin conexión · Trabajar sin internet' : 'Ver lo que falta subir';
    pendientes.textContent = sinSubir ? `${sinSubir} operación(es) sin subir` : '';
    const enConflicto = Number(localStorage.getItem('caja-conflictos')) || 0;
    conflictos.hidden = enConflicto === 0;
    conflictos.textContent = `${enConflicto} en conflicto: avise al administrador (Órdenes sin internet) · Entendido`;
}
conflictos.addEventListener('click', () => {
    localStorage.removeItem('caja-conflictos');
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
            abrirModo({ alCambiar: () => void contarPendientes().then(actualizar) });
            return;
        }
        const dialogo = document.createElement('dialog');
        dialogo.className = 'foto-caja';
        const cerrar = document.createElement('button');
        cerrar.textContent = 'Volver';
        cerrar.addEventListener('click', () => dialogo.close());
        dialogo.addEventListener('close', () => dialogo.remove());
        const titulo = document.createElement('h2');
        titulo.textContent = registro ? fecha(registro.foto) : 'Todavía no hay una foto guardada.';
        dialogo.append(cerrar, titulo);
        if (registro) {
            dialogo.append('Solo consulta: en la foto el día no está abierto.');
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
                dialogo.append(grupo);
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
            error.textContent = 'Tu rol no tiene permiso para consultar la foto de caja.';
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
                const enConflicto = subida.operaciones.filter((op) => op.estado === 'CONFLICTO').length;
                if (enConflicto) {
                    const antes = Number(localStorage.getItem('caja-conflictos')) || 0;
                    localStorage.setItem('caja-conflictos', String(antes + enConflicto));
                }
            } else if (!(await guardarFoto(registro))) return;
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
    hora.textContent = 'Sin foto guardada';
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
        aviso.append(' El navegador puede borrar la foto. Almacenamiento persistente no concedido.');
    }
}

document.addEventListener('click', async (evento) => {
    if (evento.target.id !== 'marcar-caja') return;
    const boton = evento.target;
    if (habilitada()) {
        boton.textContent = 'Este navegador ya es la caja';
        return;
    }
    if (!window.isSecureContext || !navigator.serviceWorker || !window.indexedDB) {
        boton.textContent = 'Se requiere HTTPS, service worker e IndexedDB';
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
