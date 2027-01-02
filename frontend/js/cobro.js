// Cuentas del modal de cobro (#36), sin DOM para poder probarlas con node --test. Todo en CENTAVOS
// enteros: con decimales en coma flotante, 0.1 + 0.2 no da 0.3 y la caja podría ver un centavo de más.
// Lo que corresponde cobrar (a cobrar) y la tolerancia los da siempre la API (GET /ordenes/:id/cuenta),
// nunca el texto de la pantalla (P10).

export const aCentavos = (bs) => {
    const n = Number(String(bs ?? '').replace(',', '.'));
    return Number.isFinite(n) ? Math.round(n * 100) : 0;
};

export const textoBs = (centavos) => `Bs ${(centavos / 100).toFixed(2)}`;

/**
 * Lo que la caja registra con lo que recibió una persona.
 * - El QR se registra tal cual; si supera lo que corresponde, no se puede confirmar: la diferencia se
 *   devuelve aparte (RN-14).
 * - Del efectivo recibido se registra solo lo que falta después del QR; el resto es vuelto (RF-20) y
 *   no se registra.
 * - Se puede confirmar si lo registrado cubre lo que corresponde con la tolerancia de la API (RN-07).
 * @param {object} p
 * @param {number|string} p.aCobrar     Bs que corresponden a esta persona (de la API)
 * @param {number|string} p.qr          Bs pagados por QR
 * @param {number|string} p.recibido    Bs en efectivo que entregó la persona
 * @param {number|string} p.tolerancia  Bs de tolerancia (de la API)
 */
export function calcularPago({ aCobrar, qr, recibido, tolerancia }) {
    const aCobrarC = aCentavos(aCobrar);
    const qrC = Math.max(0, aCentavos(qr));
    const recibidoC = Math.max(0, aCentavos(recibido));
    const toleranciaC = aCentavos(tolerancia);

    if (qrC > aCobrarC) {
        return {
            qrSupera: true,
            devolverQR: qrC - aCobrarC,
            efectivo: 0,
            vuelto: recibidoC,
            faltante: 0,
            puedeConfirmar: false,
            pagos: []
        };
    }

    const efectivoNecesario = aCobrarC - qrC;
    const efectivo = Math.min(recibidoC, efectivoNecesario);
    const vuelto = Math.max(0, recibidoC - efectivoNecesario);
    const faltante = aCobrarC - qrC - efectivo;
    const pagos = [];
    if (qrC > 0) pagos.push({ tipo: 'QR', monto: (qrC / 100).toFixed(2) });
    if (efectivo > 0) pagos.push({ tipo: 'EFECTIVO', monto: (efectivo / 100).toFixed(2) });

    return {
        qrSupera: false,
        devolverQR: 0,
        efectivo,
        vuelto,
        faltante,
        puedeConfirmar: pagos.length > 0 && faltante <= toleranciaC,
        pagos
    };
}

const montoValido = (texto) => {
    const limpio = String(texto ?? '')
        .trim()
        .replace(',', '.');
    return limpio === '' || Number(limpio) >= 0;
};

/**
 * Lo que muestran los campos de pago (#327, RF-71): el que la caja no tocó se llena con el resto.
 * - Sin tocar nada, todo va en efectivo. Con el efectivo escrito, el resto va a QR, y al revés.
 * - Un monto que escribió la caja nunca se cambia. Con los dos escritos no hay nada que sugerir.
 * - Si lo escrito deja un resto dentro de la tolerancia, no se sugiere: es redondeo (RN-07), y anotarlo
 *   como QR registraría dinero que nadie transfirió.
 * - Con un monto mal escrito no se sugiere nada: "5O" no puede convertirse en todo por QR.
 * @param {object} p
 * @param {number|string} p.aCobrar     Bs que corresponden a esta persona
 * @param {number|string} p.tolerancia  Bs de tolerancia
 * @param {string|null} p.efectivo      lo escrito por la caja; null si no tocó el campo
 * @param {string|null} p.qr            lo escrito por la caja; null si no tocó el campo
 * @returns {{ efectivo: string, qr: string }} el texto de cada campo
 */
export function sugerirPago({ aCobrar, tolerancia, efectivo, qr }) {
    if (efectivo !== null && qr !== null) return { efectivo, qr };
    const escrito = efectivo ?? qr ?? '';
    const escritoC = Math.max(0, aCentavos(escrito));
    const restoC = aCentavos(aCobrar) - escritoC;
    const esRedondeo = escritoC > 0 && restoC <= aCentavos(tolerancia);
    const resto = !montoValido(escrito) || restoC <= 0 || esRedondeo ? '' : (restoC / 100).toFixed(2);
    return efectivo === null ? { efectivo: resto, qr: qr ?? '' } : { efectivo, qr: resto };
}

/**
 * Por qué "Lo que consumió" puede cobrar menos de lo elegido (#555): nunca más que lo que falta en la cuenta. Con pagos
 * anteriores y el total elegido igual a lo que falta, se dice. '' en los demás casos.
 */
export function textoSoloLoQueFalta({ modo, aCobrar, falta, pagado }) {
    const aCobrarC = aCentavos(aCobrar);
    const pagadoC = aCentavos(pagado);
    if (modo !== 'items' || pagadoC <= 0 || aCobrarC <= 0 || aCobrarC !== aCentavos(falta)) return '';
    return `Es todo lo que falta: de esta cuenta ya se pagaron ${textoBs(pagadoC)}.`;
}

/** El texto del botón: cómo se va a registrar el cobro, para verlo antes de confirmar con un toque (#327, #436). */
export function textoConfirmar({ puedeConfirmar, pagos }) {
    if (!puedeConfirmar) return 'Cobrar';
    const partes = [...pagos]
        .sort((a, b) => a.tipo.localeCompare(b.tipo)) // EFECTIVO, QR: el orden de los campos
        .map((p) => `${textoBs(aCentavos(p.monto))} ${p.tipo === 'QR' ? 'por QR' : 'en efectivo'}`);
    return `Cobrar ${partes.join(' + ')}`;
}

/**
 * Qué falta para poder cobrar (#436): la frase que va encima del botón apagado. null si ya se puede.
 * `error` distingue algo mal escrito, que hay que corregir, de un dato que todavía no se puso.
 * @param {object} p
 * @param {'todo'|'monto'|'items'} p.modo
 * @param {number|string} p.falta     Bs que faltan en la cuenta (de la API)
 * @param {number|string} p.monto     lo escrito en "Un monto"
 * @param {boolean} p.hayElegidos     en "Lo que consumió", si se eligió algo
 * @param {number|string} p.aCobrar   Bs que corresponden a esta persona
 * @param {object} p.pago             lo que devuelve calcularPago
 * @returns {{ texto: string, error: boolean }|null}
 */
export function faltaParaCobrar({ modo, falta, monto = '', hayElegidos = false, aCobrar, pago }) {
    const aCobrarC = aCentavos(aCobrar);
    if (modo === 'monto' && aCentavos(monto) > aCentavos(falta)) {
        return { texto: `Lo que falta es ${textoBs(aCentavos(falta))}: escribe ese monto o uno menor.`, error: true };
    }
    if (aCobrarC <= 0) {
        if (modo === 'monto') return { texto: 'Escribe el monto de esta persona.', error: false };
        if (hayElegidos) return { texto: 'Lo que elegiste no tiene nada por cobrar.', error: false };
        return { texto: 'Elige lo que paga esta persona.', error: false };
    }
    if (pago.qrSupera) {
        const devolver = `devuelve ${textoBs(pago.devolverQR)} aparte y registra QR ${textoBs(aCobrarC)}`;
        return { texto: `El QR supera lo que corresponde: ${devolver}.`, error: true };
    }
    if (pago.puedeConfirmar) return null;
    if (pago.pagos.length === 0) return { texto: 'Escribe cuánto te dio en efectivo o por QR.', error: false };
    return { texto: `Todavía faltan ${textoBs(pago.faltante)}.`, error: true };
}

// { productos: Map(id → unidades), juegos: Map } → "productos=31:1&juegos=7:1" (sin las de 0 unidades)
export function seleccionComoQuery({ productos = new Map(), juegos = new Map() }) {
    const lista = (mapa) =>
        [...mapa]
            .filter(([, cantidad]) => cantidad > 0)
            .map(([id, cantidad]) => `${id}:${cantidad}`)
            .join(',');
    const partes = [];
    if (lista(productos)) partes.push(`productos=${lista(productos)}`);
    if (lista(juegos)) partes.push(`juegos=${lista(juegos)}`);
    return partes.join('&');
}

// La misma selección como cuerpo de POST /ordenes/:id/cobros
export function seleccionComoCuerpo({ productos = new Map(), juegos = new Map() }) {
    const lista = (mapa) =>
        [...mapa].filter(([, cantidad]) => cantidad > 0).map(([id, cantidad]) => ({ id, cantidad }));
    return { productos: lista(productos), juegos: lista(juegos) };
}

/**
 * Cuerpo de POST /ordenes/:id/cobros (#36, #282). La `clave` (UUID) va solo si hay pagos: cerrar sin
 * pago no registra dinero y el servidor la rechaza (400). Por ítems, agrega la selección.
 * @param {{ pagos: Array, seleccion?: object, porItems?: boolean, clave: string }} p
 */
export function cuerpoDelCobro({ pagos, seleccion, porItems = false, clave }) {
    const cuerpo = { pagos };
    if (porItems) Object.assign(cuerpo, seleccionComoCuerpo(seleccion));
    if (pagos.length > 0) cuerpo.clave = clave;
    return cuerpo;
}
