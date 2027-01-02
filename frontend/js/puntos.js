import { AYUDA_CELULAR, leerCelular } from '../puntos/telefono.js';

export function validarFilas(filas) {
    if (filas.length === 0) throw new Error('Agrega un número para dar Dragomonedas.');

    const telefonos = new Set();
    return filas.map((fila, indice) => {
        const telefono = leerCelular(fila.telefono);
        if (telefono === null) throw new Error(`Fila ${indice + 1}: ingresa ${AYUDA_CELULAR}.`);
        if (telefonos.has(telefono)) throw new Error(`Fila ${indice + 1}: el número está repetido.`);

        const puntos = Number(fila.puntos);
        if (!Number.isSafeInteger(puntos) || puntos <= 0) {
            throw new Error(`Fila ${indice + 1}: ingresa un número entero de Dragomonedas mayor que 0.`);
        }
        telefonos.add(telefono);
        return { telefono, puntos };
    });
}

export function armarAsignacion(clave, cobroId, filas) {
    return { clave, cobro_id: cobroId, lineas: validarFilas(filas) };
}

const textoMonedas = (n) => `${n} ${n === 1 ? 'Dragomoneda' : 'Dragomonedas'}`;

// La línea de cada número después de darlas (#553)
export const textoNuevoSaldo = ({ telefono, saldo }) => `${telefono} · Nuevo saldo: ${textoMonedas(saldo)}`;

// Lo que se dice debajo de cada número al dar Dragomonedas (#438). `saldo` viene de POST /puntos/saldos
export function textoSaldo({ nuevo, puntos }) {
    if (nuevo) return 'Número nuevo.';
    return `Tiene ${textoMonedas(puntos)}.`;
}

// El nombre de cada «Quitar» para el lector de pantalla: dice cuál quita
export function textoNombreQuitar(numero) {
    const escrito = numero.trim();
    return escrito ? `Quitar el número ${escrito}` : 'Quitar este número';
}

export function generarClave(criptografia = globalThis.crypto) {
    if (typeof criptografia.randomUUID === 'function') return criptografia.randomUUID();

    const bytes = criptografia.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
