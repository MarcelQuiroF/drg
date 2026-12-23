// Cuentas de dinero del cobro (#36), en CENTAVOS ENTEROS. Con decimales en coma flotante
// 0.1 + 0.2 no da 0.3, y una comparación con la tolerancia puede fallar por un centavo fantasma.
// Toda cuenta (prorrateo, tolerancia, lo que falta) se hace en centavos y se vuelve a Bs solo al
// responder. Funciones puras: sin base de datos, para probar los bordes exactos.
// Módulo ES compartido entre el servidor y la caja sin internet, como totales.js (#316).

// RN-07: la orden queda cobrada cuando lo que falta es ≤ 0.50 Bs. Es la ÚNICA tolerancia del
// cobro (antes finalizar usaba 0.01 y POST /pagos 0.50).
export const TOLERANCIA_CENTAVOS = 50;

export const aCentavos = (bs) => Math.round(Number(bs) * 100);
export const aBs = (centavos) => centavos / 100;
export const textoBs = (centavos) => `Bs ${(centavos / 100).toFixed(2)}`;

// Un monto que manda la caja: número o texto numérico, mayor a 0 y con hasta 2 decimales (la base
// guarda 2: antes 30.333 se redondeaba sin avisar). Devuelve los centavos, o null si no es válido.
export function montoEnCentavos(monto) {
    if (typeof monto === 'string' && monto.trim() === '') return null;
    if (typeof monto !== 'number' && typeof monto !== 'string') return null;
    const n = Number(monto);
    if (!Number.isFinite(n) || n <= 0) return null;
    const centavos = Math.round(n * 100);
    if (Math.abs(n * 100 - centavos) > 1e-6) return null;
    return centavos;
}

// Lo mismo, pero acepta 0: el dinero de la caja al abrir y al cerrar (#65). Va aparte porque un cobro de 0
// no existe, y en la caja sí puede no haber nada. Vacío no es 0: devuelve null.
export function montoDesdeCeroEnCentavos(monto) {
    const esCero = typeof monto === 'string' ? monto.trim() !== '' && Number(monto) === 0 : monto === 0;
    return esCero ? 0 : montoEnCentavos(monto);
}

/**
 * Cuánto paga una persona por las unidades que eligió (cuenta por ítems, RF-18).
 * - Paga lo que valen sus unidades con el mismo % de descuento que tiene la orden (total/subtotal):
 *   reparto proporcional, ⚠ valor de prueba hasta el 10/12 (P-02). Es el único reparto que no
 *   depende de quién paga primero.
 * - Nunca más de lo que falta.
 * - Si eligió TODAS las unidades que quedan sin pagar, paga exactamente lo que falta: el último
 *   absorbe los centavos del redondeo y lo que otros pagaron por monto.
 * @param {object} p
 * @param {number} p.valor     centavos de las unidades elegidas (precio_unitario × cantidad)
 * @param {number} p.subtotal  centavos de todos los ítems de la orden
 * @param {number} p.total     centavos del total de la orden (con descuentos)
 * @param {number} p.falta     centavos que faltan pagar (total − pagado)
 * @param {boolean} p.todasLasPendientes  si la selección cubre todas las unidades sin pagar
 */
export function aCobrarPorItems({ valor, subtotal, total, falta, todasLasPendientes }) {
    const tope = Math.max(0, falta);
    if (todasLasPendientes) return tope;
    if (subtotal <= 0) return 0;
    return Math.min(tope, Math.round((valor * total) / subtotal));
}
