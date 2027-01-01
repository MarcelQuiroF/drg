// Descuento por ítem y canje de Dragomonedas en el POS y en el cobro (#251; plan de #244, D9). Sin DOM, para
// probarlo con node --test. Aquí solo se arma el pedido y se escriben los textos: el servidor calcula todo
// el dinero (qué se descuenta, el total, lo que paga cada quien) y la pantalla solo lo muestra.
import { AYUDA_CELULAR, leerCelular } from '../puntos/telefono.js';
import { textoCantidad, textoDinero } from './utils.js';
import {
    apagado,
    campoMotivo,
    leerMotivo,
    leerValor,
    revisarCampos,
    revisarDescuentoSimple
} from './valorDescuento.js';

// Motivo que llega escrito al elegir Dragomonedas (el cajero lo puede completar)
export const MOTIVO_CANJE = 'Canje de Dragomonedas';

const MONEDAS_MAXIMAS = 1_000_000; // el mismo límite técnico del servidor

/**
 * Las líneas de la orden a las que se les puede poner un descuento propio. El servidor rechaza con 409
 * ITEM_PAGADO una línea con unidades ya pagadas por ítems (cambiaría lo que debía pagar quien ya pagó),
 * así que esas no se ofrecen. Los datos son los de GET /ordenes/:id/cuenta.
 * @returns {{ tipo: 'producto'|'juego', id: number, texto: string }[]}
 */
export function lineasParaDescuento(cuenta) {
    const lineas = [
        ...(cuenta?.productos ?? []).map((l) => ({ ...l, tipo: 'producto' })),
        // La entrada por persona es una línea de juegos (#231): su descuento va como `juego`
        ...(cuenta?.juegos ?? []).map((l) => ({ ...l, tipo: 'juego' }))
    ];
    return lineas
        .filter((l) => l.cantidad > 0 && !(l.pagadas > 0))
        .map((l) => ({ tipo: l.tipo, id: l.id, texto: textoCantidad(l.cantidad, l.nombre) }));
}

const textoMonedas = (n) => `${n} ${n === 1 ? 'Dragomoneda' : 'Dragomonedas'}`;

function leerTelefono(telefono) {
    const leido = leerCelular(telefono);
    if (leido === null) throw new Error(`Escribe ${AYUDA_CELULAR}.`);
    return leido;
}

function leerMonedas(puntos) {
    const monedas = Number(puntos);
    if (!Number.isSafeInteger(monedas) || monedas < 1 || monedas > MONEDAS_MAXIMAS) {
        throw new Error('Escribe cuántas Dragomonedas se canjean: un número entero mayor que 0.');
    }
    return monedas;
}

/**
 * Lo que valen las monedas de un canje, para mostrarlo mientras se escribe (#382, #437): "Valen Bs 40.00.". Es solo
 * para la pantalla: lo que se descuenta lo calcula el servidor, que avisa si las monedas valen más de lo que queda por
 * pagar.
 * @param {number} valorBs        cuenta.dragomonedas.valor_bs (GET /ordenes/:id/cuenta)
 * @param {string|number} puntos  lo escrito en el campo de Dragomonedas
 */
export function textoValorCanje(valorBs, puntos) {
    let monedas;
    try {
        monedas = leerMonedas(puntos);
    } catch {
        return `Una vale ${textoDinero(valorBs)}.`;
    }
    // En centavos, para que 3 × 0.10 sea 0.30
    const valor = (Math.round(Number(valorBs) * 100) * monedas) / 100;
    return `${monedas === 1 ? 'Vale' : 'Valen'} ${textoDinero(valor)}.`;
}

// Los 409 que avisan algo y se aplican igual con un segundo clic (`confirmar`): el descuento deja la cuenta en 0
// (#39), o las monedas del canje valen más de lo que descuentan (#382)
const CODIGOS_QUE_SE_CONFIRMAN = ['DESCUENTO_SUPERA_TOTAL', 'CANJE_CON_SOBRANTE'];
export const seConfirma = (codigo) => CODIGOS_QUE_SE_CONFIRMAN.includes(codigo);

const FALTA_ITEM = 'Elige a qué producto o juego se aplica el descuento.';

/**
 * Valida el diálogo y arma el pedido: POST /ordenes/:id/descuento, o POST /ordenes/:id/canjes si se canjean
 * Dragomonedas. Lanza un Error con el mensaje para mostrar si algo está mal escrito (el servidor vuelve a
 * validar todo).
 * @param {object} p
 * @param {number} p.ordenId
 * @param {'P'|'M'} [p.tipo]      porcentaje o monto en Bs. En un canje no cuenta: el servidor calcula los Bs (#382)
 * @param {string} [p.valor]
 * @param {string} p.motivo
 * @param {{ tipo: string, id: number }|null} [p.item]   la línea, o null para toda la cuenta
 * @param {boolean} [p.faltaItem] se eligió "Un producto o juego" y todavía no cuál: nunca pasa a toda la cuenta
 * @param {{ telefono: string, puntos: string|number }|null} [p.canje]   null si no se canjea
 * @param {string} p.clave        UUID que se genera al abrir el diálogo y se reusa en los reintentos
 * @param {boolean} [p.confirmar] el servidor avisó que supera lo que queda por pagar (#39)
 * @returns {{ ruta: string, cuerpo: object }}
 */
export function armarPedido({
    ordenId,
    tipo,
    valor,
    motivo,
    item = null,
    faltaItem = false,
    canje = null,
    clave,
    confirmar = false
}) {
    if (faltaItem) throw new Error(FALTA_ITEM);
    const cuerpo = canje ? {} : leerValor(tipo, valor);

    cuerpo.comentario = leerMotivo(motivo);
    if (item) cuerpo.item = { tipo: item.tipo, id: item.id };
    cuerpo.clave = clave;

    if (canje) {
        cuerpo.telefono = leerTelefono(canje.telefono);
        cuerpo.puntos = leerMonedas(canje.puntos);
    }
    if (confirmar) cuerpo.confirmar = true;
    return { ruta: `/ordenes/${ordenId}/${canje ? 'canjes' : 'descuento'}`, cuerpo };
}

/**
 * Qué dice el botón con lo escrito hasta ahora y qué falta para encenderlo (#437): "Aplicar 10 %", "Aplicar Bs 10.00" o
 * "Canjear 2 Dragomonedas". Recibe lo mismo que armarPedido.
 */
export function revisarDescuento({ tipo, valor, motivo, canje = null, faltaItem = false }) {
    if (faltaItem) return apagado(FALTA_ITEM);
    if (!canje) return revisarDescuentoSimple({ tipo, valor, motivo });
    return revisarCampos(
        [
            {
                nombre: 'el celular del cliente',
                texto: canje.telefono,
                leer: () => leerTelefono(canje.telefono)
            },
            { nombre: 'las Dragomonedas', texto: canje.puntos, leer: () => leerMonedas(canje.puntos), corregir: true },
            campoMotivo(motivo)
        ],
        () => `Canjear ${textoMonedas(leerMonedas(canje.puntos))}`
    );
}

// El pedido sin la confirmación: si es el mismo que el servidor avisó que supera el total, el segundo clic
// ("Aplicar igual") lo confirma. Cambiar cualquier dato vuelve a pedir el aviso (#39).
export const huellaDelPedido = ({ cuerpo }) => JSON.stringify({ ...cuerpo, confirmar: undefined });

/** "Tiene 12 Dragomonedas.", o "Número nuevo" si todavía no es cliente (POST /puntos/saldos) */
export const textoSaldo = (saldo) =>
    saldo.nuevo ? 'Número nuevo: todavía no tiene Dragomonedas.' : `Tiene ${textoMonedas(saldo.puntos)}.`;

/**
 * El mensaje de un pedido rechazado. SALDO_INSUFICIENTE muestra el saldo que trae el servidor; los demás
 * 409 (orden cobrada, día cerrado, ITEM_PAGADO, DESCUENTO_SUPERA_ITEM…) llevan su propio mensaje.
 */
export function mensajeDeError(datos, porDefecto = 'No se pudo aplicar el descuento.') {
    if (datos?.codigo === 'SALDO_INSUFICIENTE') {
        const saldo = Number.isFinite(Number(datos.saldo)) ? Number(datos.saldo) : 0;
        const numero = datos.telefono ? ` ${datos.telefono}` : '';
        return `El número${numero} tiene ${textoMonedas(saldo)}: no alcanza para este canje.`;
    }
    return datos?.message || porDefecto;
}

// ---------------------------------------------------------------------------------------------
// Cómo se muestra un descuento en la orden y en la cuenta
// ---------------------------------------------------------------------------------------------

/**
 * Cómo se nombra un descuento de lista_descuentos (GET /ordenes/:id/cuenta): "Descuento 10 % · Cliente frecuente".
 * El monto va aparte (textoDescontado), en su columna (#433).
 */
export function textoDescuento(descuento) {
    const partes = [descuento.tipo === 'PORCENTAJE' ? `Descuento ${descuento.valor} %` : 'Descuento'];
    if (descuento.motivo) partes.push(descuento.motivo);
    if (descuento.canje) {
        partes.push(descuento.canje.telefono ?? 'número borrado');
    }
    return partes.join(' · ');
}

/** "− Bs 15.00": los Bs que de verdad descontó, ya calculados por el servidor */
export const textoDescontado = (descuento) => `− ${textoDinero(descuento.descontado)}`;

/** Los descuentos propios de una línea: item = { tipo: 'producto'|'juego', id } */
export const descuentosDeLinea = (lista, tipo, id) =>
    (lista ?? []).filter((d) => d.item && d.item.tipo === tipo && d.item.id === id);

/** Los descuentos de toda la cuenta (sin ítem) */
export const descuentosGenerales = (lista) => (lista ?? []).filter((d) => !d.item);

/** El tipo de línea de la API para una línea de la orden de la pantalla ('entrada' es una línea de juegos) */
export const tipoDeItem = (tipoDeLinea) => (tipoDeLinea === 'producto' ? 'producto' : 'juego');

/** El nombre de la línea de la cuenta a la que se aplica un descuento (item = { tipo, id }) */
export function nombreDeLinea(cuenta, item) {
    const lineas = item.tipo === 'producto' ? cuenta?.productos : cuenta?.juegos;
    return (lineas ?? []).find((l) => l.id === item.id)?.nombre ?? 'un producto o juego';
}
