// Lo que dice la ventana de cobro (#436): cuánto falta, qué se descontó y qué se cobró ya. Sin DOM, para probarlo con
// node --test. Todos los montos son los de GET /ordenes/:id/cuenta: aquí no se calcula ninguno (P10).
import { descuentosGenerales, nombreDeLinea, textoDescontado } from './descuento.js';
import { horaLocal, textoDinero } from './utils.js';

/** { falta: 'Falta Bs 54.40', pagado: ' · ya pagaron Bs 50.00' }; `pagado` queda vacío si nadie pagó todavía */
export const textoFalta = ({ falta, pagado }) => ({
    falta: `Falta ${textoDinero(falta)}`,
    pagado: pagado > 0 ? ` · ya pagaron ${textoDinero(pagado)}` : ''
});

const nombreDescuento = (d) => (d.tipo === 'PORCENTAJE' ? `descuento de ${d.valor} %` : 'descuento');

const textoDescontadoCon = (descuento, linea = '') =>
    [
        `Con ${nombreDescuento(descuento)}${linea && ` en ${linea}`}: ${textoDescontado(descuento)}`,
        descuento.motivo,
        descuento.canje && (descuento.canje.telefono ?? 'número borrado')
    ]
        .filter(Boolean)
        .join(' · ');

/** "Con descuento de 10 %: − Bs 11.60 · Cliente frecuente". El de un producto dice cuál; un canje, el número. */
export const textosDeDescuentos = (cuenta) =>
    (cuenta.lista_descuentos ?? []).map((d) => textoDescontadoCon(d, d.item ? nombreDeLinea(cuenta, d.item) : ''));

/** El descuento propio de una línea, debajo de ella: ahí ya se sabe de qué producto es */
export const textoDescuentoDeLinea = (descuento) => textoDescontadoCon(descuento);

/**
 * Los precios de la lista son los del menú: avisa que el descuento de toda la cuenta todavía falta restarlo (RF-18).
 * '' si no hay ninguno.
 */
export function textoReparto(descuentos) {
    const generales = descuentosGenerales(descuentos);
    if (generales.length === 0) return '';
    if (generales.length > 1) return 'Los descuentos de toda la cuenta se reparten entre todo lo pedido.';
    const [uno] = generales;
    const cuanto = uno.tipo === 'PORCENTAJE' ? `${uno.valor} %` : textoDinero(uno.descontado);
    return `El descuento de ${cuanto} se reparte entre todo lo pedido.`;
}

/** "Bs 18.00 cada uno", y si alguien pagó una parte, "Bs 18.00 cada uno · 1 ya pagado" */
export function textoPrecio({ precio_unitario: precio, pagadas, pendientes }) {
    const partes = [`${textoDinero(precio)} cada uno`];
    if (pagadas > 0 && pendientes > 0) partes.push(`${pagadas} ya pagado${pagadas === 1 ? '' : 's'}`);
    return partes.join(' · ');
}

/** Un cobro ya hecho: la hora y sus pagos. { hora: '17:05', pagos: [{ monto: 'Bs 50.00', forma: 'en efectivo' }] } */
export const datosDelCobro = ({ fecha, pagos }) => ({
    hora: horaLocal(fecha),
    pagos: [...pagos]
        .sort((a, b) => a.tipo.localeCompare(b.tipo)) // EFECTIVO, QR: el orden de los campos
        .map(({ tipo, monto }) => ({ monto: textoDinero(monto), forma: tipo === 'QR' ? 'por QR' : 'en efectivo' }))
});

/** Lo que dice la ventana cuando no falta nada. Si se perdona un redondeo (RN-07), dice cuánto. */
export const textoNadaPorCobrar = ({ falta }) =>
    (falta > 0 ? `Se perdonan ${textoDinero(falta)} de redondeo. ` : '') + 'Al cerrar la cuenta, la mesa queda libre.';
