'use strict';

const { ROL_ADMIN } = require('./permisos');

// Zonas de un producto (RF-14, #32): a qué comanda va (cocina o cafetería) y en qué pestaña del
// POS aparece (comida o bebida). Es una lista CERRADA y esta constante es su única fuente en el
// backend; la base la repite en la restricción CHECK producto_zona_valida (migración
// 20261125180000-cerrar-zonas-de-producto). ⚠ Valor de prueba hasta el 10/12 (P-12): si el dueño
// pide otra zona, se agrega aquí y en una migración nueva que cambie el CHECK.
const ZONAS_PRODUCTO = Object.freeze(['COCINA', 'CAFETERIA']);

// 'cocina ', 'Cafetería' → 'COCINA', 'CAFETERIA'. Solo mayúsculas, espacios y tildes: no adivina
// sinónimos ('Barra' sigue sin ser válida y responde 400).
function normalizarZona(zona) {
    if (zona == null) return zona;
    return String(zona).normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toUpperCase();
}

// Qué zona prepara cada rol (#204, plan de la PWA del personal §5). Cocina y cafetería ven, preparan
// y entregan SOLO su zona; el ADMIN prepara todas. Un rol que no está aquí (mesero, cajero) ve todas
// las zonas, porque entrega lo de cualquiera, y no prepara ninguna. ⚠ Si el dueño dice que el cajero
// también hace las bebidas (P-30), se agrega aquí CAJERO → ['CAFETERIA'] y se le da comandas.preparar
// en config/permisos.js, sin tocar las rutas (entonces también vería solo cafetería en la lista).
const ZONAS_QUE_PREPARA = Object.freeze({
    COCINA: Object.freeze(['COCINA']),
    CAFETERIA: Object.freeze(['CAFETERIA'])
});

const tieneZonaPropia = (rol) => Object.prototype.hasOwnProperty.call(ZONAS_QUE_PREPARA, rol);

// Zonas de las comandas que el rol ve en la lista. Son también las que puede entregar (#423): nadie
// entrega lo que no ve. No se usa zonasQuePrepara porque el mesero y el cajero entregan sin preparar.
function zonasQueVe(rol) {
    return tieneZonaPropia(rol) ? ZONAS_QUE_PREPARA[rol] : ZONAS_PRODUCTO;
}

// Zonas en las que el rol puede mover Pendiente, En preparación y Listo
function zonasQuePrepara(rol) {
    if (tieneZonaPropia(rol)) return ZONAS_QUE_PREPARA[rol];
    return rol === ROL_ADMIN ? ZONAS_PRODUCTO : [];
}

module.exports = { ZONAS_PRODUCTO, ZONAS_QUE_PREPARA, normalizarZona, zonasQueVe, zonasQuePrepara };
