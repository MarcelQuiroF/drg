// Misma normalización que backend/src/utils/telefono.js.
export function normalizarTelefono(valor) {
    if (valor === null || valor === undefined) return null;
    if (typeof valor !== 'string' && typeof valor !== 'number') return String(valor);
    const texto = String(valor).replace(/[\s\-.()]/g, '');
    if (texto === '') return null;
    return texto.replace(/^\+/, '').replace(/^(?:00)?591(\d{8})$/, '$1');
}

export const esCelularBoliviano = (texto) => typeof texto === 'string' && /^[67][0-9]{7}$/.test(texto);

export function validarFilas(filas) {
    if (filas.length === 0) throw new Error('Agrega un número para asignar Dragomonedas.');

    const telefonos = new Set();
    return filas.map((fila, indice) => {
        const telefono = normalizarTelefono(fila.telefono);
        if (!esCelularBoliviano(telefono)) {
            throw new Error(`Fila ${indice + 1}: ingresa un celular boliviano de 8 dígitos que empiece con 6 o 7.`);
        }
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
