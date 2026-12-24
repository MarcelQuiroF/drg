// Diálogo de descuento compartido por el POS y el modal de cobro (#251, D9 del plan de #244). Es el mismo
// para los dos: toda la cuenta o un ítem, en % o en Bs, y si el cliente quiere, canjear Dragomonedas
// viendo su saldo y cuántos Bs valen (#382) antes de confirmar. Aquí solo se piden los datos y se muestran
// las respuestas: el servidor calcula el total y lo que paga cada quien (como en el cobro de #36).
// - La clave del pedido se genera al abrir el diálogo y se reusa en cada reintento: si la respuesta se
//   pierde, el servidor no crea otro descuento ni cobra las monedas dos veces (H2 de #244, D6).
// - El diálogo es un <dialog> nativo (capa superior del navegador): se ve sobre el modal de cobro.
import { authFetch } from '../api.js';
import { leerCelular } from '../../puntos/telefono.js';
import { generarClave } from '../puntos.js';
import {
    MOTIVO_CANJE,
    armarPedido,
    huellaDelPedido,
    lineasParaDescuento,
    mensajeDeError,
    seConfirma,
    textoSaldo,
    textoValorCanje
} from '../descuento.js';

/**
 * @param {object} p
 * @param {number} p.ordenId
 * @param {(resultado: object) => void} [p.alAplicar]  el descuento o el canje quedó guardado (la pantalla
 *        recarga la orden o la cuenta)
 */
export async function abrirDialogoDescuento({ ordenId, alAplicar }) {
    const dialogo = document.getElementById('plantilla-descuento').content.firstElementChild.cloneNode(true);
    const formulario = dialogo.querySelector('form');
    const campos = formulario.querySelector('fieldset');
    const el = formulario.elements;
    const filaItem = formulario.querySelector('.descuento-linea');
    const bloqueCanje = formulario.querySelector('.descuento-canje');
    const bloqueValor = formulario.querySelector('.descuento-valor');
    const valorCanje = formulario.querySelector('.descuento-canje-valor');
    const estadoSaldo = formulario.querySelector('.descuento-saldo');
    const error = formulario.querySelector('[role="alert"]');
    const aplicar = formulario.querySelector('[type="submit"]');
    const cerrar = formulario.querySelector('.descuento-cerrar');

    const clave = generarClave(); // una por apertura: los reintentos la reusan
    let porConfirmar = null; // huella del pedido que el servidor avisó que supera el total (#39)
    let lineas = [];
    let consultaSaldo = null;
    let valorBs = null; // cuánto vale una Dragomoneda: llega con la cuenta

    const mostrarError = (mensaje) => {
        error.textContent = mensaje;
        error.hidden = !mensaje;
    };
    // Cambiar cualquier dato vuelve a pedir el aviso del total (#39) y borra el mensaje anterior
    const reiniciarAviso = () => {
        porConfirmar = null;
        aplicar.textContent = 'Aplicar';
        mostrarError('');
    };

    // --- Alcance: toda la cuenta, o una de las líneas que todavía no se pagó ---
    const alcance = () => formulario.elements.alcance.value;
    const alcanceCambiado = () => {
        filaItem.hidden = alcance() !== 'item';
        reiniciarAviso();
    };
    for (const radio of formulario.querySelectorAll('[name="alcance"]'))
        radio.addEventListener('change', alcanceCambiado);

    // --- Canjear Dragomonedas: el saldo se ve antes de confirmar ---
    const consultarSaldo = async (telefono) => {
        consultaSaldo?.abort();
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
    // El % o los Bs no se escriben en un canje: el servidor descuenta monedas × valor
    const mostrarValorCanje = () => {
        valorCanje.textContent = valorBs === null ? '' : textoValorCanje(valorBs, el.puntos.value);
    };
    el.puntos.addEventListener('input', mostrarValorCanje);
    el.canjear.addEventListener('change', () => {
        bloqueCanje.hidden = !el.canjear.checked;
        bloqueValor.hidden = el.canjear.checked;
        if (el.canjear.checked) {
            // El motivo llega escrito y se puede completar; no se pisa uno que el cajero ya escribió
            if (el.motivo.value.trim() === '') el.motivo.value = MOTIVO_CANJE;
            el.telefono.focus();
        } else {
            consultaSaldo?.abort();
            estadoSaldo.textContent = '';
        }
        reiniciarAviso();
    });
    el.telefono.addEventListener('input', () => {
        consultaSaldo?.abort();
        estadoSaldo.textContent = '';
        const telefono = leerCelular(el.telefono.value);
        if (telefono !== null) void consultarSaldo(telefono);
    });
    for (const nombre of ['tipo', 'valor', 'motivo', 'linea', 'puntos', 'telefono']) {
        el[nombre].addEventListener('input', reiniciarAviso);
    }

    // --- Cerrar ---
    const cerrarDialogo = () => dialogo.close();
    cerrar.addEventListener('click', cerrarDialogo);
    dialogo.addEventListener('cancel', (evento) => {
        if (aplicar.disabled) evento.preventDefault(); // mientras el pedido viaja no se cierra
    });
    dialogo.addEventListener('close', () => {
        consultaSaldo?.abort();
        dialogo.remove();
    });

    // --- Aplicar ---
    formulario.addEventListener('submit', async (evento) => {
        evento.preventDefault();
        if (aplicar.disabled) return;

        let pedido;
        try {
            const item = alcance() === 'item' ? lineas[Number(el.linea.value)] : null;
            if (alcance() === 'item' && !item) throw new Error('Elija el ítem al que se aplica el descuento.');
            const base = {
                ordenId,
                tipo: el.tipo.value,
                valor: el.valor.value,
                motivo: el.motivo.value,
                item: item && { tipo: item.tipo, id: item.id },
                canje: el.canjear.checked ? { telefono: el.telefono.value, puntos: el.puntos.value } : null,
                clave
            };
            pedido = armarPedido(base);
            // El segundo clic ("Aplicar igual") confirma el mismo pedido que el servidor avisó que supera el total
            if (porConfirmar === huellaDelPedido(pedido)) pedido = armarPedido({ ...base, confirmar: true });
        } catch (fallo) {
            mostrarError(fallo.message);
            return;
        }

        mostrarError('');
        campos.disabled = aplicar.disabled = cerrar.disabled = true;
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
                mostrarError(
                    'Un intento anterior ya guardó un descuento con esta ventana. Ciérrela y revise la orden.'
                );
                cerrar.textContent = 'Cerrar';
                alAplicar?.(datos);
            } else {
                mostrarError(mensajeDeError(datos));
            }
        } catch {
            mostrarError('Error de conexión con el servidor.');
        } finally {
            aplicar.removeAttribute('aria-busy');
            campos.disabled = aplicar.disabled = !reabrir;
            cerrar.disabled = false;
        }
    });

    document.body.append(dialogo);
    try {
        dialogo.showModal();
    } catch (fallo) {
        dialogo.remove();
        throw fallo;
    }

    // Las líneas a las que se les puede poner un descuento propio salen de la cuenta de la API
    try {
        const res = await authFetch(`/ordenes/${ordenId}/cuenta`);
        const cuenta = await res.json().catch(() => ({}));
        if (!dialogo.open) return;
        if (!res.ok) {
            mostrarError(cuenta.message || 'No se pudo leer la orden.');
            return;
        }
        // #382: una orden con entrada por persona no canjea; el servidor también lo rechaza
        el.canjear.disabled = !cuenta.dragomonedas.permitidas;
        el.canjear.closest('label').hidden = el.canjear.disabled;
        valorBs = cuenta.dragomonedas.valor_bs;
        mostrarValorCanje();
        lineas = lineasParaDescuento(cuenta);
        lineas.forEach((linea, i) => el.linea.add(new Option(linea.texto, String(i))));
        if (lineas.length === 0) {
            // Sin líneas por pagar no hay a qué ponerle un descuento propio
            formulario.querySelector('[name="alcance"][value="item"]').disabled = true;
        }
    } catch {
        if (dialogo.open) mostrarError('Error de conexión con el servidor.');
    }
    el.valor.focus();
}
