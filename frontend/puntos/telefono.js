// La regla de los teléfonos de los clientes, en un solo lugar (#164, #392). La usan el servidor
// (backend/src/utils/telefono.js), la caja, el panel y esta PWA: si cada uno tuviera su copia, uno
// podría dar las Dragomonedas a un número y otro buscarlas en otro.
//
// Está en frontend/puntos/ porque el subdominio de los clientes solo publica esta carpeta (despliegue-nube.md
// §7): desde js/compartido/ la PWA no lo podría cargar. No puede usar nada de Node ni del DOM.
//
// Hay dos reglas, a propósito:
// - El teléfono de un cliente o de una reserva es amplio: de 7 a 15 dígitos (CHECK cliente_telefono_formato).
// - Para las Dragomonedas el número decide de quién son, así que es estricto (leerCelular):
//   · boliviano: 8 dígitos que empiezan con 6 o 7, con o sin 591;
//   · extranjero: con + y el código de país (P-27). ⚠ Valor de prueba: cualquier país, sin revisar el
//     largo de cada uno.
//
// La base guarda solo los dígitos: 71234567 y 5491123456789. La migración 20261210100000-agregar-puntos-a-cliente.js
// normaliza los números de antes con la misma regla, escrita en SQL: si cambia lo que se guarda, hace falta
// una migración nueva.

// Lo que se quita sin preguntar: espacios, guiones, puntos y paréntesis
const SEPARADORES = /[\s\-.()]/g;
const PREFIJO_BOLIVIA = /^(?:00)?591(\d{8})$/;
const FORMATO_BASE = /^[0-9]{7,15}$/;
const CELULAR_BOLIVIA = /^[67][0-9]{7}$/;

export const AYUDA_CELULAR =
    'un celular boliviano de 8 dígitos que empiece con 6 o 7, o uno extranjero con + y el código de país (ej. +54 9 11 2345 6789)';

/**
 * El teléfono como se guarda: solo los dígitos, sin el prefijo de Bolivia. No valida: un texto con letras
 * vuelve con las letras, y el que llama decide qué hacer con `esTelefonoValido`.
 * @param {unknown} valor
 * @returns {string|null} null si viene vacío
 */
export function normalizarTelefono(valor) {
    if (valor === null || valor === undefined) return null;
    if (typeof valor !== 'string' && typeof valor !== 'number') return String(valor);
    let texto = String(valor).replace(SEPARADORES, '');
    if (texto === '') return null;
    if (texto.startsWith('+')) texto = texto.slice(1);
    return texto.replace(PREFIJO_BOLIVIA, '$1');
}

export const esTelefonoValido = (texto) => typeof texto === 'string' && FORMATO_BASE.test(texto);

/**
 * Un número para las Dragomonedas, escrito siempre igual: "71234567" o "+5491123456789". Es lo que viaja
 * entre las pantallas y la API de puntos.
 *
 * El + es obligatorio en uno extranjero: sin él, 712345678 (un celular boliviano con un dígito de más) pasaría
 * por extranjero. Y como la base no guarda el +, se rechazan los que se confundirían con uno boliviano:
 * - un +591 que no es un celular boliviano (casi siempre, uno mal escrito);
 * - uno extranjero de 8 dígitos en total que empieza con 6 o 7 (algunas islas del Pacífico, como +682 50123).
 * @param {unknown} valor
 * @returns {string|null} null si no sirve para las Dragomonedas
 */
export function leerCelular(valor) {
    if (typeof valor !== 'string' && typeof valor !== 'number') return null;
    const texto = String(valor).replace(SEPARADORES, '');
    const digitos = normalizarTelefono(texto);
    if (!esTelefonoValido(digitos)) return null;

    const esBoliviano = CELULAR_BOLIVIA.test(digitos);
    const traeOtroPais = /^\+(?!591)[1-9]/.test(texto);
    if (traeOtroPais) return esBoliviano ? null : `+${digitos}`;
    return esBoliviano ? digitos : null;
}

/** Cómo se guarda en la base (cliente.telefono) un número de leerCelular: sin el + */
export const telefonoGuardado = (celular) => celular.replace('+', '');

/**
 * Al revés: cómo se escribe un cliente.telefono en las Dragomonedas, con + si es extranjero. Lo que devuelve
 * se puede volver a mandar a la API. Un teléfono que no sirve para los puntos vuelve como está.
 * @param {string|null|undefined} telefono
 * @returns {string|null}
 */
export function escribirCelular(telefono) {
    return leerCelular(`+${telefono}`) ?? telefono ?? null;
}
