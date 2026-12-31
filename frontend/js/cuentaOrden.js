// La cuenta del panel de la orden, leída como una resta (#433): subtotal, cada descuento y total. Sin DOM, para
// probarlo con node --test. Todos los montos son los de GET /ordenes/:id/cuenta: aquí no se calcula ninguno (P10).
import { nombreDeLinea, textoDescontado, textoDescuento } from './descuento.js';
import { textoDinero } from './utils.js';

/**
 * @param {object} cuenta  la respuesta de GET /ordenes/:id/cuenta
 * @returns {{ subtotal: string|null, descuentos: object[], total: string, pagado: string|null }}
 *          `subtotal` es null sin descuentos (diría lo mismo que el total) y `pagado`, sin cobros
 */
export function resumenDeCuenta(cuenta) {
    const descuentos = (cuenta.lista_descuentos ?? []).map((d) => ({
        id: d.id,
        // El de un producto dice de cuál es: en la resta ya no está debajo de su línea
        texto: d.item ? `${textoDescuento(d)} (${nombreDeLinea(cuenta, d.item)})` : textoDescuento(d),
        monto: textoDescontado(d),
        motivo: d.motivo || 'Descuento',
        canje: Boolean(d.canje)
    }));
    return {
        subtotal: descuentos.length > 0 ? textoDinero(cuenta.subtotal) : null,
        descuentos,
        total: textoDinero(cuenta.total),
        pagado: cuenta.pagado > 0 ? `Pagado ${textoDinero(cuenta.pagado)} · Falta ${textoDinero(cuenta.falta)}` : null
    };
}
