import { AYUDA_CELULAR, leerCelular } from '../puntos/telefono.js';

export function validarFilas(filas) {
    if (filas.length === 0) throw new Error('Agrega un número para asignar Dragomonedas.');

    const telefonos = new Set();
    return filas.map((fila, indice) => {
        const telefono = leerCelular(fila.telefono);
        if (telefono === null) throw new Error(`Fila ${indice + 1}: ingresa ${AYUDA_CELULAR}.`);
        if (telefonos.has(telefono)) throw new Error(`Fila ${indice + 1}: el número está repetido.`);

        const puntos = Number(fila.puntos);
        if (!Number.isSafeInteger(puntos) || puntos <= 0) {
            throw new Error(`Fila ${indice + 1}: ingresa un número entero de puntos mayor que 0.`);
        }
        telefonos.add(telefono);
        return { telefono, puntos };
    });
}

export function armarAsignacion(clave, cobroId, filas) {
    return { clave, cobro_id: cobroId, lineas: validarFilas(filas) };
}

export function generarClave(criptografia = globalThis.crypto) {
    if (typeof criptografia.randomUUID === 'function') return criptografia.randomUUID();

    const bytes = criptografia.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
