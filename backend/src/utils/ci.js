'use strict';

// CI de un cliente (#274). "7700123LP", "7700123lp", " 7700123LP " y "7700123 LP" son la misma
// persona: el CI se guarda NORMALIZADO, sin espacios (ni en los bordes ni en medio) y en mayúsculas.
// Un CI = un cliente vigente: lo garantiza el índice único cliente_ci_unico, que está definido sobre
// la misma normalización escrita en SQL, así que también protege lo que se escriba fuera de
// clienteService.
//
// La migración 20261217100000-agregar-restricciones-unicas.js normaliza los CI que ya existen y crea
// el índice con esta regla. Si se cambia aquí, se cambia allá con una migración nueva.
//
// El CI de los empleados no pasa por aquí: se recorta en empleadoService (limpiarCi) y es único por
// la restricción empleado_ci_key.

/**
 * Quita todos los espacios y pasa a mayúsculas. No valida el largo (lo hace el modelo Cliente).
 * @param {unknown} valor
 * @returns {string|null} null si viene vacío o solo con espacios
 */
function normalizarCi(valor) {
    if (valor === null || valor === undefined) return null;
    const ci = String(valor).replace(/\s/g, '').toUpperCase();
    return ci === '' ? null : ci;
}

module.exports = { normalizarCi };
