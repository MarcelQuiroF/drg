'use strict';

// Teléfono de un cliente (#164). Desde las Dragomonedas, un número = un cliente: "7123 4567",
// "+591 71234567" y "71234567" tienen que ser el mismo cliente. Por eso el teléfono se guarda
// NORMALIZADO: solo dígitos, sin separadores y sin el prefijo de Bolivia (591 o 00591).
//
// - Formato que acepta la base (CHECK cliente_telefono_formato): de 7 a 15 dígitos. Es amplio a
//   propósito: una reserva puede venir de un número extranjero por WhatsApp.
// - Para los puntos se pide además un celular boliviano: 8 dígitos que empiezan con 6 o 7.
//   ⚠ Valor de prueba: si se aceptan números extranjeros está pendiente de definir con el dueño (P-27).
//
// La migración 20261210100000-agregar-puntos-a-cliente.js normaliza los números que ya existen con
// la misma regla, escrita en SQL. Si se cambia aquí, se cambia allá con una migración nueva.

// Lo que se quita sin preguntar: espacios, guiones, puntos y paréntesis
const SEPARADORES = /[\s\-.()]/g;
const PREFIJO_BOLIVIA = /^(?:00)?591(\d{8})$/;
const FORMATO_BASE = /^[0-9]{7,15}$/;
const CELULAR_BOLIVIA = /^[67][0-9]{7}$/;

/**
 * Deja solo los dígitos del número, sin el prefijo de Bolivia. No valida: un texto con letras
 * vuelve con las letras, y el que llama decide qué hacer con `esTelefonoValido`.
 * @param {unknown} valor
 * @returns {string|null} null si viene vacío
 */
function normalizarTelefono(valor) {
    if (valor === null || valor === undefined) return null;
    if (typeof valor !== 'string' && typeof valor !== 'number') return String(valor);
    let texto = String(valor).replace(SEPARADORES, '');
    if (texto === '') return null;
    if (texto.startsWith('+')) texto = texto.slice(1);
    return texto.replace(PREFIJO_BOLIVIA, '$1');
}

const esTelefonoValido = (texto) => typeof texto === 'string' && FORMATO_BASE.test(texto);
const esCelularBoliviano = (texto) => typeof texto === 'string' && CELULAR_BOLIVIA.test(texto);

module.exports = { normalizarTelefono, esTelefonoValido, esCelularBoliviano };
