'use strict';

// CI de un cliente (#274) o de un empleado (#571). "7700123LP", "7700123lp", " 7700123LP " y "7700123 LP" son la misma
// persona: el CI se guarda NORMALIZADO, sin espacios (ni en los bordes ni en medio) y en mayúsculas.
// Un CI = un cliente vigente (índice cliente_ci_unico) y un solo empleado, aunque esté borrado (índice
// empleado_ci_unico). Los dos índices están definidos sobre la misma normalización escrita en SQL, así que
// también protegen lo que se escriba fuera de los servicios.
//
// Las migraciones 20261217100000-agregar-restricciones-unicas.js y 20270102100000-normalizar-ci-de-empleado.js
// normalizan los CI que ya existen y crean los índices con esta regla. Si se cambia aquí, se cambia allá con una
// migración nueva.
//
// Como el CI guardado está normalizado, se busca con `where: { ci: normalizarCi(ci) }`.

/**
 * Quita todos los espacios y pasa a mayúsculas. No valida el largo (lo hacen los modelos).
 * @param {unknown} valor
 * @returns {string|null} null si viene vacío o solo con espacios
 */
function normalizarCi(valor) {
    if (valor === null || valor === undefined) return null;
    const ci = String(valor).replace(/\s/g, '').toUpperCase();
    return ci === '' ? null : ci;
}

module.exports = { normalizarCi };
