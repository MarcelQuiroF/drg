// Ventana de descuento compartida por el POS y la de cobro (#251, #437): a qué se aplica, cómo se descuenta (%, Bs o
// Dragomonedas, viendo el saldo y cuánto valen) y por qué. Aquí solo se piden los datos y se muestran las respuestas:
// el servidor calcula el total y lo que paga cada quien (como en el cobro de #36).
// - La clave del pedido se genera al abrir el diálogo y se reusa en cada reintento: si la respuesta se
//   pierde, el servidor no crea otro descuento ni cobra las monedas dos veces (H2 de #244, D6).
// - Es un <dialog> nativo (capa superior del navegador): se ve sobre la ventana de cobro y al cerrarse le devuelve
//   el foco.
import { authFetch } from '../api.js';
import { leerCelular } from '../../puntos/telefono.js';
import { generarClave } from '../puntos.js';
import {
    MOTIVO_CANJE,
    armarPedido,
    huellaDelPedido,
    lineasParaDescuento,
    mensajeDeError,
    revisarDescuento,
    seConfirma,
    textoSaldo,
    textoValorCanje
} from '../descuento.js';
import { FORMA_INICIAL, YA_SE_GUARDO, pintarRevision, ponerForma } from '../valorDescuento.js';
import { prepararDialogo } from './dialogo.js';

/**
 * @param {object} p
 * @param {number} p.ordenId
 * @param {string} [p.mesa]  su nombre, para el título
 * @param {(resultado: object) => void} [p.alAplicar]  el descuento o el canje quedó guardado (la pantalla
 *        recarga la orden o la cuenta)
 */
export async function abrirDialogoDescuento({ ordenId, mesa = '', alAplicar }) {
    const dialogo = document.getElementById('plantilla-descuento').content.firstElementChild.cloneNode(true);
    const formulario = dialogo.querySelector('form');
    const campos = formulario.querySelector('fieldset');
    const el = formulario.elements;
    const opcion = (valor) => formulario.querySelector(`[type="radio"][value="${valor}"]`);
    const filaLinea = formulario.querySelector('[data-linea]');
    const bloqueValor = formulario.querySelector('[data-valor]');
    const bloqueCanje = formulario.querySelector('[data-canje]');
    const estadoSaldo = formulario.querySelector('[data-saldo]');
    const valorCanje = formulario.querySelector('[data-vale]');
    const error = formulario.querySelector('[role="alert"]');
    const motivoApagado = formulario.querySelector('.motivo-apagado');
    const aplicar = formulario.querySelector('[type="submit"]');
    const cancelar = formulario.querySelector('[data-cerrar]');

    const clave = generarClave(); // una por apertura: los reintentos la reusan
    let porConfirmar = null; // huella del pedido que el servidor avisó que supera el total (#39)
    let lineas = [];
    let consultaSaldo = null;
    let valorBs = null; // cuánto vale una Dragomoneda: llega con la cuenta
    let enviando = false;

    dialogo.querySelector('h2').textContent = mesa ? `Descuento · ${mesa}` : 'Descuento';
    prepararDialogo(dialogo, { puedeCerrar: () => !enviando });
    dialogo.addEventListener('close', () => {
        consultaSaldo?.abort();
        dialogo.remove();
    });

    const mostrarError = (mensaje) => {
        error.textContent = mensaje;
        error.hidden = !mensaje;
    };
    const esCanje = () => el.tipo.value === 'D';
    const lineaElegida = () => (el.alcance.value === 'item' ? lineas[Number(el.linea.value || -1)] : null);

    /** Lo escrito, para armarPedido y para el texto del botón */
    const leerFormulario = () => {
        const item = lineaElegida();
        return {
            ordenId,
            tipo: el.tipo.value,
            valor: el.valor.value,
            motivo: el.motivo.value,
            item: item && { tipo: item.tipo, id: item.id },
            faltaItem: item === undefined,
            canje: esCanje() ? { telefono: el.telefono.value, puntos: el.puntos.value } : null,
            clave
        };
    };

    // Cambiar cualquier dato vuelve a pedir el aviso del total (#39), borra el mensaje anterior y pone en el botón lo
    // que va a pasar, o lo apaga y dice qué falta
    const actualizar = () => {
        porConfirmar = null;
        mostrarError('');
        valorCanje.textContent = valorBs === null ? '' : textoValorCanje(valorBs, el.puntos.value);
        pintarRevision(revisarDescuento(leerFormulario()), aplicar, motivoApagado);
    };

    // --- Dragomonedas: el saldo se ve antes de confirmar ---
    const consultarSaldo = async (telefono) => {
        const consulta = new AbortController();
        consultaSaldo = consulta;
        estadoSaldo.textContent = 'Consultando saldo…';
        try {
            const res = await authFetch('/puntos/saldos', {
                method: 'POST',
                body: JSON.stringify({ telefonos: [telefono] }),
                signal: consulta.signal
            });
            const datos = await res.json().catch(() => ({}));
            if (consulta.signal.aborted || !dialogo.open) return;
            const saldo = datos.saldos?.find((s) => s.telefono === telefono);
            estadoSaldo.textContent =
                res.ok && saldo ? textoSaldo(saldo) : datos.message || 'No se pudo consultar el saldo.';
        } catch {
            if (!consulta.signal.aborted && dialogo.open)
                estadoSaldo.textContent = 'Error de conexión al consultar el saldo.';
        }
    };
    const telefonoCambiado = () => {
        consultaSaldo?.abort();
        estadoSaldo.textContent = '';
        const telefono = leerCelular(el.telefono.value);
        if (telefono !== null) void consultarSaldo(telefono);
    };

    // --- ¿Cómo se descuenta? ---
    const formaCambiada = () => {
        const canje = esCanje();
        bloqueValor.hidden = canje;
        bloqueCanje.hidden = !canje;
        // El motivo del canje llega escrito, sin pisar uno de la persona; y no se queda en un descuento que no es canje
        if (canje && el.motivo.value.trim() === '') el.motivo.value = MOTIVO_CANJE;
        else if (!canje && el.motivo.value === MOTIVO_CANJE) el.motivo.value = '';
        if (!canje) ponerForma(formulario, el.tipo.value);
    };

    formulario.addEventListener('input', ({ target }) => {
        if (target.name === 'alcance') filaLinea.hidden = target.value !== 'item';
        else if (target.name === 'tipo') formaCambiada();
        else if (target.name === 'telefono') telefonoCambiado();
        actualizar();
    });

    // --- Aplicar ---
    formulario.addEventListener('submit', async (evento) => {
        evento.preventDefault();
        if (aplicar.disabled) return;

        let pedido;
        try {
            const datos = leerFormulario();
            pedido = armarPedido(datos);
            // El segundo clic ("Aplicar igual") confirma el mismo pedido que el servidor avisó que supera el total
            if (porConfirmar === huellaDelPedido(pedido)) pedido = armarPedido({ ...datos, confirmar: true });
        } catch (fallo) {
            mostrarError(fallo.message);
            return;
        }

        mostrarError('');
        enviando = campos.disabled = aplicar.disabled = cancelar.disabled = true;
        let reabrir = true;
        aplicar.setAttribute('aria-busy', 'true');
        try {
            const res = await authFetch(pedido.ruta, { method: 'POST', body: JSON.stringify(pedido.cuerpo) });
            const datos = await res.json().catch(() => ({}));
            if (res.ok) {
                reabrir = false;
                dialogo.close();
                alAplicar?.(datos);
                return;
            }
            if (seConfirma(datos.codigo)) {
                porConfirmar = huellaDelPedido(pedido);
                aplicar.textContent = 'Aplicar igual';
                mostrarError(`Aviso: ${datos.message}`);
            } else if (datos.codigo === 'CLAVE_USADA') {
                // Un intento anterior sí se guardó (la respuesta se perdió) y este es otro pedido: no se repite
                reabrir = false;
                mostrarError(YA_SE_GUARDO);
                cancelar.textContent = 'Cerrar';
                alAplicar?.(datos);
            } else {
                mostrarError(mensajeDeError(datos));
            }
        } catch {
            mostrarError('Error de conexión con el servidor.');
        } finally {
            aplicar.removeAttribute('aria-busy');
            campos.disabled = aplicar.disabled = !reabrir;
            enviando = cancelar.disabled = false;
        }
    });

    el.tipo.value = FORMA_INICIAL;
    formaCambiada();
    actualizar();
    document.body.append(dialogo);
    try {
        dialogo.showModal();
    } catch (fallo) {
        dialogo.remove();
        throw fallo;
    }
    el.valor.focus();

    // Las líneas a las que se les puede poner un descuento propio, y si se puede canjear, salen de la cuenta de la API.
    // Hasta que llega, esas dos opciones están apagadas
    try {
        const res = await authFetch(`/ordenes/${ordenId}/cuenta`);
        const cuenta = await res.json().catch(() => ({}));
        if (!dialogo.open) return;
        if (!res.ok) {
            mostrarError(cuenta.message || 'No se pudo leer la orden.');
            return;
        }
        // #382: una orden con entrada por persona no canjea; el servidor también lo rechaza
        opcion('D').disabled = !cuenta.dragomonedas.permitidas;
        opcion('D').closest('label').hidden = !cuenta.dragomonedas.permitidas;
        valorBs = cuenta.dragomonedas.valor_bs;
        lineas = lineasParaDescuento(cuenta);
        lineas.forEach((linea, i) => el.linea.add(new Option(linea.texto, String(i))));
        // Sin líneas por pagar no hay a qué ponerle un descuento propio
        opcion('item').disabled = lineas.length === 0;
    } catch {
        if (dialogo.open) mostrarError('Error de conexión con el servidor.');
    }
}
