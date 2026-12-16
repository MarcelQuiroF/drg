const SEPARADORES = /[\s\-.()]/g;
const PREFIJO_BOLIVIA = /^(?:00)?591(\d{8})$/;
const CELULAR_BOLIVIA = /^[67][0-9]{7}$/;

export const NOMBRE_PUNTOS = 'Dragomonedas';

// Misma normalización que backend/src/utils/telefono.js.
export function normalizarTelefono(valor) {
    if (valor === null || valor === undefined) return null;
    if (typeof valor !== 'string' && typeof valor !== 'number') return String(valor);
    let texto = String(valor).replace(SEPARADORES, '');
    if (texto === '') return null;
    if (texto.startsWith('+')) texto = texto.slice(1);
    return texto.replace(PREFIJO_BOLIVIA, '$1');
}

export const esCelularBoliviano = (texto) => typeof texto === 'string' && CELULAR_BOLIVIA.test(texto);

export function consultaInicial(guardado) {
    const consultar = esCelularBoliviano(guardado);
    return { telefono: consultar ? guardado : '', consultar };
}

export function telefonoParaGuardar(telefono, recordar = true) {
    return recordar && esCelularBoliviano(telefono) ? telefono : null;
}

export function armarVista({ estado, puntos, sinConexion = false, reintentar }) {
    if (sinConexion) return { mensaje: 'Para ver tu saldo necesitas internet' };
    if (estado === 400) return { mensaje: 'Revisa tu número de celular', invalido: true };
    if (estado === 429) {
        const segundos = reintentar?.trim();
        const espera = /^[0-9]+$/.test(segundos) && Number.isSafeInteger(Number(segundos)) ? Number(segundos) : 60;
        return { mensaje: 'Demasiadas consultas, intenta en un minuto', espera };
    }
    if (estado === 200 && Number.isSafeInteger(puntos) && puntos >= 0) return { puntos };
    return { mensaje: 'Servicio no disponible' };
}

export async function consultarPuntos(telefono, solicitar = fetch) {
    let respuesta;
    try {
        respuesta = await solicitar('/api/v1/publico/puntos', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ telefono }),
            credentials: 'omit',
            cache: 'no-store'
        });
    } catch {
        return armarVista({ sinConexion: true });
    }

    if (respuesta.status !== 200) {
        return armarVista({ estado: respuesta.status, reintentar: respuesta.headers.get('Retry-After') });
    }

    try {
        const datos = await respuesta.json();
        return armarVista({ estado: respuesta.status, puntos: datos?.puntos });
    } catch {
        return armarVista({ estado: respuesta.status });
    }
}
