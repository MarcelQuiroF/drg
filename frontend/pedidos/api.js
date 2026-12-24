const CLAVE = 'drg_pedidos_token';
const LIMITE_PETICION = 10_000;

export function leerToken() {
    return localStorage.getItem(CLAVE);
}

export function guardarToken(token) {
    if (token) localStorage.setItem(CLAVE, token);
    else localStorage.removeItem(CLAVE);
}

export async function pedirApi(ruta, { token, datos, signal, metodo } = {}) {
    const headers = {};
    if (token) headers.Authorization = `Bearer ${token}`;
    if (datos) headers['Content-Type'] = 'application/json';
    const controlador = new AbortController();
    const cancelar = () => controlador.abort();
    if (signal?.aborted) cancelar();
    else signal?.addEventListener('abort', cancelar, { once: true });

    const limite = setTimeout(cancelar, LIMITE_PETICION);
    let respuesta;
    let resultado;
    try {
        respuesta = await fetch(`/api/v1${ruta}`, {
            method: metodo ?? (datos ? 'POST' : 'GET'),
            headers,
            body: datos ? JSON.stringify(datos) : undefined,
            signal: controlador.signal,
            cache: 'no-cache'
        });
        resultado = await respuesta.json().catch((error) => {
            if (error instanceof SyntaxError && !controlador.signal.aborted) return null;
            throw error;
        });
    } catch (error) {
        if (signal?.aborted) throw error;
        throw Object.assign(new Error('Sin conexión'), { sinConexion: true });
    } finally {
        clearTimeout(limite);
        signal?.removeEventListener('abort', cancelar);
    }
    if (!respuesta.ok || !resultado) {
        throw Object.assign(new Error(resultado?.message || 'No se pudo consultar el sistema de pedidos.'), {
            estado: respuesta.status,
            codigo: resultado?.codigo,
            reserva: resultado?.reserva,
            // Los contadores de ahora, con 409 COMANDA_CAMBIO
            comanda: resultado?.comanda,
            // Qué línea del pedido se rechazó, con 404 PRODUCTO_NO_EXISTE
            linea: resultado?.linea
        });
    }
    return resultado;
}
