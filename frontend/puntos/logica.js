import { leerCelular } from './telefono.js';

export const NOMBRE_PUNTOS = 'Dragomonedas';

// #553: con una sola se escribe en singular
export const unidadDePuntos = (puntos) => (puntos === 1 ? 'Dragomoneda' : NOMBRE_PUNTOS);

// Solo se guarda un número ya escrito como lo deja leerCelular; otra cosa en el celular no se consulta.
const esGuardable = (telefono) => typeof telefono === 'string' && leerCelular(telefono) === telefono;

export function consultaInicial(guardado) {
    const consultar = esGuardable(guardado);
    return { telefono: consultar ? guardado : '', consultar };
}

// La frase del pie cambia con el saldo a la vista: ahí la casilla permite que el número no se guarde
export function textoDelPie(conSaldo) {
    return conSaldo
        ? 'Con la casilla marcada, tu número se guarda solo en este celular.'
        : 'Tu número se guarda solo en este celular, para mostrarte tu saldo la próxima vez.';
}

export function telefonoParaGuardar(telefono, recordar = true) {
    return recordar && esGuardable(telefono) ? telefono : null;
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
