// Cálculo único del total de una orden (#248, plan de #244, decisión D2). Función pura, en CENTAVOS
// ENTEROS: sin base de datos, para probar los bordes exactos (tests/ordenes/totales.test.js).
//
// Antes el total se calculaba en seis lugares (el total de la orden, el valor de un descuento nuevo, el
// panel del admin, la cuenta por ítems, la distribución del dashboard), cada uno a su manera y en
// coma flotante. Con descuentos por ítem eso ya no alcanza: si uno se olvida de restar el descuento de
// una línea, cobra de más o de menos. Ahora todos llaman a esta función.
//
// Es un módulo ES compartido (#316, ADR-016 decisión 5): el servidor lo carga desde
// backend/src/utils/totales.js y la caja lo importa para cobrar sin internet. Así lo que se le dice al
// cliente durante un corte es lo que el servidor calcula al volver. No puede usar nada de Node ni del DOM.
//
// Reglas (D2):
// 1. Cada descuento por ítem baja SU línea: un monto, o un porcentaje del valor de la línea
//    (precio_unitario × cantidad). Nunca la deja por debajo de 0.
// 2. Los descuentos generales se aplican sobre el SUBTOTAL NETO (la suma de las líneas ya con sus
//    descuentos propios): un porcentaje, sobre ese neto; un monto, tal cual. El total nunca baja de 0.
//    Así un juego pagado con Dragomonedas no se descuenta dos veces con el porcentaje general.
// 3. Si los descuentos suman más de lo que hay, cuentan solo hasta llegar a 0, en el orden en que se
//    aplicaron (por id): `descontado` dice lo que de verdad descontó cada uno.
// 4. Cada descuento se redondea al centavo y el total es el neto menos esos centavos: así la suma del
//    panel es exactamente lo que la orden dejó de cobrar. La mitad de un centavo se redondea hacia
//    ABAJO en el descuento (15 % de 18.50 = 2.775 → 2.77, total 15.73): es lo que pasaba hasta hoy,
//    cuando la base redondeaba el total (15.725 → 15.73), y así ninguna orden de antes cambia.
//
// En una orden sin descuentos por ítem el neto es el subtotal y el resultado es el de siempre.

/**
 * @typedef {object} LineaDeTotal
 * @property {string} clave     identifica la línea: 'p:<id>' (producto) o 'j:<id>' (juego o entrada)
 * @property {number} precio    centavos de una unidad (precio_unitario)
 * @property {number} cantidad  unidades (personas, en la entrada)
 *
 * @typedef {object} DescuentoDeTotal
 * @property {number} id
 * @property {number} monto       centavos (0 si es un porcentaje)
 * @property {number} porcentaje  entero de 0 a 100 (0 si es un monto)
 * @property {string|null} linea  clave de la línea, o null si es general
 */

export const claveDeLinea = (tipo, id) => `${tipo === 'producto' ? 'p' : 'j'}:${id}`;

// Centavos que pide un descuento sobre una base (el valor de su línea, o el subtotal neto). El
// porcentaje se calcula con enteros: base × porcentaje son centésimos de centavo; + 49 y la división
// entera redondean al centavo con la mitad hacia abajo (regla 4).
export function nominal(descuento, base) {
    if (descuento.monto > 0) return descuento.monto;
    return Math.floor((base * (descuento.porcentaje || 0) + 49) / 100);
}

const porId = (a, b) => a.id - b.id;

/**
 * @param {{ lineas: LineaDeTotal[], descuentos: DescuentoDeTotal[] }} orden
 * @returns {{
 *   subtotal: number,
 *   neto: number,
 *   total: number,
 *   totalSinTope: number,
 *   lineas: Object<string, { bruto: number, descuento: number, neto: number }>,
 *   descontado: Object<number, number>
 * }} todo en centavos. `subtotal` es el bruto (lo que valían los ítems), `neto` el subtotal después
 * de los descuentos por ítem, `total` lo que se cobra y `totalSinTope` lo que daría sin el tope de 0
 * (negativo si los descuentos generales piden más que el neto: sirve para avisar que un descuento
 * "supera lo que queda por pagar"). Un descuento por ítem cuya línea no está en
 * `lineas` (quitada) no descuenta nada.
 */
export function calcularTotales({ lineas = [], descuentos = [] }) {
    const porLinea = {};
    let subtotal = 0;
    for (const l of lineas) {
        const bruto = l.precio * l.cantidad;
        porLinea[l.clave] = { bruto, descuento: 0, neto: bruto };
        subtotal += bruto;
    }

    const descontado = {};
    const generales = [];
    for (const d of [...descuentos].sort(porId)) {
        if (d.linea === null || d.linea === undefined) {
            generales.push(d);
            continue;
        }
        const linea = porLinea[d.linea];
        if (!linea) {
            descontado[d.id] = 0;
            continue;
        }
        const aplicado = Math.min(nominal(d, linea.bruto), linea.neto);
        linea.descuento += aplicado;
        linea.neto -= aplicado;
        descontado[d.id] = aplicado;
    }

    const neto = Object.values(porLinea).reduce((s, l) => s + l.neto, 0);
    let queda = neto;
    let pedidoGeneral = 0;
    for (const d of generales) {
        const pide = nominal(d, neto);
        const aplicado = Math.min(pide, queda);
        descontado[d.id] = aplicado;
        queda -= aplicado;
        pedidoGeneral += pide;
    }

    return { subtotal, neto, total: queda, totalSinTope: neto - pedidoGeneral, lineas: porLinea, descontado };
}

/**
 * Valor neto (centavos, puede tener fracción) de `unidades` de una línea: su parte del neto de la
 * línea. Con un descuento propio, el descuento se reparte entre todas sus unidades (D3): 3 cafés de
 * 10 Bs con 6 Bs de descuento valen 8 Bs cada uno.
 */
export function valorDeUnidades(linea, cantidad, unidades) {
    if (!linea || cantidad <= 0) return 0;
    return (linea.neto * unidades) / cantidad;
}
