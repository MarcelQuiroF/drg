// Avisos de "Listo" con la app minimizada o el celular bloqueado (RF-65, #386, ADR-019): suscribe este celular a las
// notificaciones del sistema (Web Push). Quién las recibe y cuándo dejan de llegar lo decide el servidor.
export const TEXTOS = {
    ofrecer: 'Recibe el aviso de "Listo" aunque minimices la app o bloquees el celular.',
    instalar:
        'Para recibir el aviso de "Listo" con la app minimizada en iPhone o iPad: en Safari toca Compartir, "Agregar a inicio", y entra desde ese ícono.',
    bloqueado:
        'Los avisos de "Listo" están bloqueados en este celular. Para recibirlos con la app minimizada, permite las notificaciones de Pedidos en los ajustes y vuelve a abrir la app.',
    apagado: 'Apagados: solo te enteras con la app abierta.',
    activo: 'Activados: avisa aunque la app esté minimizada o el celular bloqueado.'
};

// Que alguien los apagó a propósito en este celular (#405). Sin esto, al volver a abrir la app se activarían solos.
const CLAVE_APAGADOS = 'drg_pedidos_avisos_apagados';

const ESPERA_TRABAJADOR = 2000;

// Un iPad se presenta como Mac, pero con pantalla táctil
const esIos = ({ userAgent, maxTouchPoints }) =>
    /iPhone|iPad|iPod/.test(userAgent) || (/Macintosh/.test(userAgent) && maxTouchPoints > 1);

const aBase64Url = (bytes) =>
    btoa(String.fromCharCode(...new Uint8Array(bytes)))
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replace(/=+$/, '');

// Pregunta al service worker activo si sabe mostrar avisos. Hasta que se toca "Hay una versión nueva" sigue el
// anterior, y un aviso que llega y no se muestra hace que iPhone le quite el permiso a la app.
function sabeAvisar(trabajador) {
    return new Promise((responder) => {
        const canal = new MessageChannel();
        const terminar = (respuesta) => {
            clearTimeout(limite);
            canal.port1.close();
            responder(respuesta);
        };
        const limite = setTimeout(() => terminar(false), ESPERA_TRABAJADOR);
        canal.port1.onmessage = () => terminar(true);
        trabajador.postMessage('AVISOS', [canal.port2]);
    });
}

// pedir(ruta, datos): llama a la API con la sesión. alCambiar(): el estado cambió y hay que dibujar.
// Estados: null (no hay nada que mostrar), 'ofrecer', 'instalar', 'bloqueado', 'apagado' y 'activo'.
export function crearAvisos({ pedir, alCambiar, entorno = globalThis, almacen = entorno.localStorage }) {
    let estado = null;
    let clave = null;
    // Salir y entrar enseguida: la suscripción nueva espera a que termine de borrarse la anterior
    let olvidando = Promise.resolve();

    function cambiar(nuevo) {
        if (estado === nuevo) return;
        estado = nuevo;
        alCambiar();
    }

    async function suscribir() {
        await olvidando;
        const { pushManager } = await entorno.navigator.serviceWorker.ready;
        let suscripcion = await pushManager.getSubscription();
        const usada = suscripcion?.options?.applicationServerKey;
        // El servidor cambió de claves: la suscripción anterior ya no sirve
        if (usada && aBase64Url(usada) !== clave) {
            await suscripcion.unsubscribe();
            suscripcion = null;
        }
        suscripcion ??= await pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: clave });
        await pedir('/avisos/suscripciones', suscripcion.toJSON());
    }

    // Al iniciar sesión. Con el permiso ya dado, vuelve a suscribir el celular sin preguntar: la suscripción dura lo
    // que dura la sesión. Si algo falla queda el botón, y nunca interrumpe la toma de pedidos.
    async function preparar() {
        const { navigator, Notification, PushManager, isSecureContext } = entorno;
        cambiar(null);
        if (!isSecureContext || !navigator.serviceWorker) return;
        const soportado = Boolean(Notification && PushManager);
        // En iPhone solo funciona desde el ícono de inicio; si ya entró por ahí, su iOS es anterior al 16.4
        if (!soportado && (!esIos(navigator) || navigator.standalone)) return;
        try {
            ({ clave } = await pedir('/avisos/clave'));
            if (!clave) return;
            if (!soportado) return cambiar('instalar');
            if (!(await sabeAvisar((await navigator.serviceWorker.ready).active))) return;
        } catch {
            return;
        }
        if (Notification.permission === 'denied') return cambiar('bloqueado');
        if (Notification.permission !== 'granted') return cambiar('ofrecer');
        if (almacen?.getItem(CLAVE_APAGADOS)) return cambiar('apagado');
        try {
            await suscribir();
            cambiar('activo');
        } catch {
            cambiar('ofrecer');
        }
    }

    // Al tocar "Activar avisos". El permiso se pide ANTES de cualquier otra espera: iPhone solo lo acepta como
    // respuesta directa a un toque. Devuelve el texto para mostrar.
    async function activar() {
        try {
            const permiso = await entorno.Notification.requestPermission();
            if (permiso === 'denied') {
                cambiar('bloqueado');
                return '';
            }
            if (permiso !== 'granted') return '';
            await suscribir();
            almacen?.removeItem(CLAVE_APAGADOS);
            cambiar('activo');
            return 'Avisos activados en este celular.';
        } catch {
            return 'No se pudieron activar los avisos. Revisa la conexión e inténtalo de nuevo.';
        }
    }

    async function registroActual() {
        return entorno.navigator.serviceWorker?.getRegistration('/pedidos/');
    }

    // Quita de la bandeja los avisos que ya se vieron en la app
    async function limpiar() {
        try {
            const enBandeja = (await (await registroActual())?.getNotifications?.()) ?? [];
            enBandeja.forEach((aviso) => aviso.close());
        } catch {
            // Quedan en la bandeja: no afecta a la app.
        }
    }

    async function quitarSuscripcion() {
        await limpiar();
        const suscripcion = await (await registroActual())?.pushManager?.getSubscription();
        await suscripcion?.unsubscribe();
    }

    // Al apagar el interruptor. Quitar la suscripción del celular alcanza: el servidor la borra cuando el servicio de
    // avisos le responde que ya no existe.
    async function desactivar() {
        try {
            await quitarSuscripcion();
            almacen?.setItem(CLAVE_APAGADOS, '1');
            cambiar('apagado');
            return 'Avisos apagados en este celular.';
        } catch {
            return 'No se pudieron apagar los avisos. Inténtalo de nuevo.';
        }
    }

    // Con "Cerrar sesión". El servidor ya corta los avisos de una sesión cerrada (#191); esto cubre salir sin conexión.
    function olvidar() {
        cambiar(null);
        olvidando = quitarSuscripcion().catch(() => {});
        return olvidando;
    }

    return { estado: () => estado, preparar, activar, desactivar, limpiar, olvidar };
}
