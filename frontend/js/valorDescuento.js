// Lo que comparten la caja y el celular al aplicar un descuento (#437): en qué unidad empieza, cómo se lee lo escrito
// y qué dice el botón. Un solo lugar, para que el mismo "10" no sea 10 % en un lado y Bs 10.00 en el otro.
import { textoDinero } from './utils.js';

// ⚠ Pendiente de definir con el dueño (#454): en qué empieza, 'P' (porcentaje) o 'M' (monto en Bs). Se cambia aquí.
export const FORMA_INICIAL = 'P';

const FORMAS = {
    P: { etiqueta: 'Porcentaje', nombre: 'el porcentaje', unidad: '%', ejemplo: '0', teclado: 'numeric' },
    M: { etiqueta: 'Monto', nombre: 'el monto', unidad: 'Bs', ejemplo: '0.00', teclado: 'decimal' }
};

const MOTIVO_MINIMO = 3;
const MOTIVO_MAXIMO = 255;

// Un intento anterior sí se guardó (la respuesta se perdió) y lo que se manda ahora es otra cosa (409 CLAVE_USADA)
export const YA_SE_GUARDO = 'Un intento anterior ya guardó un descuento con esta ventana. Ciérrala y revisa la orden.';

/** { porcentaje } o { monto }, como los espera el servidor. Lanza un Error con el mensaje para mostrar. */
export function leerValor(tipo, valor) {
    const texto = String(valor ?? '').trim();
    const numero = Number(texto.replace(',', '.'));
    // Solo dígitos y una coma o un punto: Number() también entiende "1e2" y "0x10"
    if (!/^\d*[.,]?\d*$/.test(texto) || !(numero > 0)) throw new Error('Escribe un valor mayor que 0.');
    if (tipo === 'P') {
        if (!Number.isInteger(numero) || numero > 100) throw new Error('El porcentaje es un número entero de 1 a 100.');
        return { porcentaje: numero };
    }
    // Se cuentan los escritos: "1.000" es mil para quien lo escribe, y sería Bs 1.00
    if (/[.,]\d{3,}$/.test(texto)) throw new Error('El monto tiene como máximo 2 decimales.');
    return { monto: numero };
}

/** El motivo sin espacios en los bordes (RN-06). Lanza un Error con el mensaje para mostrar. */
export function leerMotivo(motivo) {
    const texto = String(motivo ?? '').trim();
    if (texto.length < MOTIVO_MINIMO) throw new Error(`El motivo es obligatorio (mín. ${MOTIVO_MINIMO} caracteres).`);
    if (texto.length > MOTIVO_MAXIMO) throw new Error(`El motivo admite hasta ${MOTIVO_MAXIMO} caracteres.`);
    return texto;
}

// Cada dato que revisa revisarCampos: cómo se nombra si falta, lo escrito y cómo se lee. `corregir` distingue algo mal
// escrito (150 %) de algo que se está terminando de escribir (el motivo, el celular): solo lo primero va en rojo.
const campoValor = (tipo, valor) => ({
    nombre: FORMAS[tipo].nombre,
    texto: valor,
    leer: () => leerValor(tipo, valor),
    corregir: true
});
export const campoMotivo = (motivo) => ({ nombre: 'el motivo', texto: motivo, leer: () => leerMotivo(motivo) });

/** El botón apagado, con la frase de lo que falta */
export const apagado = (falta, corregir = false) => ({ listo: false, boton: 'Aplicar descuento', falta, corregir });

const enLista = new Intl.ListFormat('es');
const estaVacio = ({ texto }) => String(texto ?? '').trim() === '';

/**
 * El botón y la frase que va encima mientras está apagado: "Escribe el porcentaje y el motivo."
 * @param {object[]} campos      en el orden de la ventana
 * @param {() => string} boton   lo que dice el botón con todo bien escrito
 * @returns {{ listo: boolean, boton: string, falta: string, corregir: boolean }}
 */
export function revisarCampos(campos, boton) {
    for (const campo of campos) {
        if (estaVacio(campo)) continue;
        try {
            campo.leer();
        } catch (error) {
            return apagado(error.message, campo.corregir === true);
        }
    }
    const faltan = campos.filter(estaVacio).map(({ nombre }) => nombre);
    if (faltan.length) return apagado(`Escribe ${enLista.format(faltan)}.`);
    return { listo: true, boton: boton(), falta: '', corregir: false };
}

// "Aplicar 10 %" o "Aplicar Bs 10.00": el botón repite lo que va a pasar
function textoAplicar(tipo, valor) {
    const { porcentaje, monto } = leerValor(tipo, valor);
    return `Aplicar ${porcentaje ? `${porcentaje} %` : textoDinero(monto)}`;
}

/** Un descuento en % o en Bs: lo que dice el botón y lo que falta. Igual en la caja y en el celular. */
export const revisarDescuentoSimple = ({ tipo, valor, motivo }) =>
    revisarCampos([campoValor(tipo, valor), campoMotivo(motivo)], () => textoAplicar(tipo, valor));

/** El campo del valor con la etiqueta y la unidad de esa forma. Lo escrito se borra: un 10 (%) no pasa a ser Bs 10. */
export function ponerForma(formulario, tipo) {
    const { etiqueta, unidad, ejemplo, teclado } = FORMAS[tipo];
    formulario.querySelector('[data-etiqueta]').textContent = etiqueta;
    const signo = formulario.querySelector('[data-unidad]');
    signo.textContent = unidad;
    signo.dataset.unidad = tipo;
    const { valor } = formulario.elements;
    valor.value = '';
    valor.placeholder = ejemplo;
    valor.inputMode = teclado;
}

/** Pinta lo que devuelve revisarCampos: el botón, y encima lo que falta */
export function pintarRevision({ listo, boton: texto, falta, corregir }, boton, motivo) {
    boton.textContent = texto;
    boton.disabled = !listo;
    motivo.textContent = falta;
    motivo.hidden = listo;
    motivo.classList.toggle('por-corregir', corregir);
}
