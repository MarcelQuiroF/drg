// Los campos Efectivo y QR del cobro (#327, RF-71), iguales con internet (cobrar.js) y sin internet
// (sinInternet.js). Recuerda qué campo tocó la caja y llena el otro con el resto; las cuentas son de cobro.js.
import { calcularPago, sugerirPago } from './cobro.js';

// Un <input type="number"> con un texto inválido devuelve '' en value: se distingue del campo vacío, que
// significa "nada en efectivo" y pasa todo a QR
const leer = (campo) => (campo.validity?.badInput ? 'inválido' : campo.value);

/**
 * @param {{ efectivo: HTMLInputElement, qr: HTMLInputElement, alCambiar: Function }} p
 *        alCambiar: la caja tocó o escribió un campo; quien llama vuelve a pedir `calcular`
 */
export function crearCamposDePago({ efectivo, qr, alCambiar }) {
    const tocado = { efectivo: false, qr: false };
    efectivo.oninput = () => {
        tocado.efectivo = true;
        alCambiar();
    };
    qr.oninput = () => {
        tocado.qr = true;
        alCambiar();
    };
    // Con click y no con focus: quien recorre los campos con Tab no borra la sugerencia sin querer
    // (y al escribir la reemplaza igual, porque Tab deja el texto seleccionado)
    efectivo.onclick = () => {
        if (tocado.efectivo) return;
        tocado.efectivo = true;
        efectivo.value = '';
        alCambiar();
    };
    qr.onclick = () => {
        if (!tocado.qr) qr.select();
    };

    return {
        /** Olvida lo escrito: la siguiente persona empieza con la sugerencia */
        reiniciar() {
            tocado.efectivo = false;
            tocado.qr = false;
            efectivo.value = '';
            qr.value = '';
        },
        /** Llena el campo sin tocar y devuelve la cuenta (calcularPago) de lo que se ve */
        calcular({ aCobrar, tolerancia }) {
            const escrito = {
                efectivo: tocado.efectivo ? leer(efectivo) : null,
                qr: tocado.qr ? leer(qr) : null
            };
            const visto = sugerirPago({ aCobrar, tolerancia, ...escrito });
            // Solo se escribe en el campo que la caja no tocó: reescribir el otro le movería el cursor
            if (!tocado.efectivo) efectivo.value = visto.efectivo;
            if (!tocado.qr) qr.value = visto.qr;
            return calcularPago({ aCobrar, tolerancia, qr: visto.qr, recibido: visto.efectivo });
        }
    };
}
