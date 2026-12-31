// Modal Cobrar del POS (#36, RF-18, RF-20). Reemplaza a "Finalizar Cobro", que leía el total del texto
// de la pantalla y mandaba todo a POST /ordenes/:id/finalizar (P10).
// - Al abrirse pide GET /ordenes/:id/cuenta: total, pagado, falta, ítems con unidades pendientes,
//   cobros y la tolerancia. Nada de dinero sale del DOM.
// - Tres formas de cobrar a una persona: todo lo que falta, un monto, o las unidades que consumió
//   (el servidor calcula lo que paga esa selección: ?productos=…&juegos=…).
// - El efectivo aparece con lo que corresponde pagar y el resto pasa solo a QR (RF-71, js/camposPago.js).
//   Las cuentas están en js/cobro.js (centavos, sin DOM, con pruebas).
// - Después de un cobro parcial el modal sigue abierto con la cuenta nueva (siguiente persona).
import { authFetch } from '../api.js';
import { horaLocal, trabajando } from '../utils.js';
import { aCentavos, cuerpoDelCobro, seleccionComoQuery, textoBs, textoConfirmar } from '../cobro.js';
import { crearCamposDePago } from '../camposPago.js';
import { generarClave } from '../puntos.js';
import { descuentosDeLinea, nombreDeLinea, textoDescontado, textoDescuento } from '../descuento.js';
import { abrirDialogoDescuento } from './descuento.js';

const ROLES_QUE_ANULAN = ['ADMIN', 'CAJERO']; // pagos.anular; la protección real es la del servidor
const CODIGOS_QUE_RECARGAN = ['PAGO_SUPERA', 'ITEM_YA_PAGADO', 'PAGO_INSUFICIENTE', 'CLAVE_USADA'];

let estado = null;
let campos = null; // los campos Efectivo y QR

const $ = (id) => document.getElementById(id);

const mostrarError = (mensaje) => {
    const el = $('payment-error-msg');
    el.textContent = mensaje || '';
    el.className = mensaje ? 'error-text-visible' : 'error-text-hidden';
};

const mostrarAviso = (mensaje) => {
    const el = $('payment-error-msg');
    el.textContent = mensaje;
    el.className = 'error-text-visible cobro-aviso-ok';
};

const nuevaSeleccion = () => ({ productos: new Map(), juegos: new Map() });

/**
 * @param {number} ordenId
 * @param {{ alCobrar: Function, alCambiar: Function }} acciones  alCobrar: la orden quedó cobrada;
 *        alCambiar: cambió lo pagado (cobro parcial o anulado)
 */
export async function abrirModalCobro(ordenId, acciones = {}) {
    // #282: la clave del cobro en curso. Se reusa si el pedido falla (sin respuesta, doble clic): si el
    // primero sí llegó, el servidor responde el mismo cobro (repetido) o, si cambió el monto,
    // CLAVE_USADA, y nunca cobra dos veces. Se genera otra después de cada cobro registrado.
    estado = {
        ordenId,
        acciones,
        cuenta: null,
        modo: 'todo',
        seleccion: nuevaSeleccion(),
        aCobrar: 0,
        consulta: 0,
        clave: generarClave()
    };
    prepararEventos();
    limpiarPago();
    mostrarError('');
    elegirModo('todo');
    $('payment-modal').classList.add('custom-modal-visible');
    $('modal-overlay').classList.add('modal-overlay-visible');
    await cargarCuenta();
}

export function cerrarModalCobro() {
    $('payment-modal').classList.remove('custom-modal-visible');
    $('modal-overlay').classList.remove('modal-overlay-visible');
    estado = null;
}

function prepararEventos() {
    document.querySelectorAll('.cobro-modo').forEach((boton) => {
        boton.onclick = () => {
            elegirModo(boton.dataset.modo);
            actualizarACobrar();
        };
    });
    $('cobro-monto').oninput = () => actualizarACobrar();
    campos = crearCamposDePago({
        efectivo: $('input-pago-efectivo'),
        qr: $('input-pago-qr'),
        alCambiar: recalcular
    });
    $('btn-confirm-payment').onclick = confirmar;
    // #251: el mismo diálogo del POS; al aplicar, cambió el total: se avisa al POS y se recarga la cuenta
    $('btn-cobro-descuento').onclick = () => {
        if (!estado) return;
        abrirDialogoDescuento({
            ordenId: estado.ordenId,
            alAplicar: async () => {
                if (!estado) return;
                estado.acciones.alCambiar?.();
                await cargarCuenta();
            }
        });
    };
    $('btn-cancel-payment').onclick = cerrarModalCobro;
    $('close-payment-modal').onclick = cerrarModalCobro;
}

function limpiarPago() {
    campos.reiniciar();
    $('cobro-monto').value = '';
    // Hasta que llegue la cuenta no hay nada que confirmar: el botón no muestra el monto anterior
    $('btn-confirm-payment').textContent = 'Confirmar pago';
    $('btn-confirm-payment').disabled = true;
}

function elegirModo(modo) {
    estado.modo = modo;
    document.querySelectorAll('.cobro-modo').forEach((b) => b.classList.toggle('activo', b.dataset.modo === modo));
    $('cobro-panel-monto').hidden = modo !== 'monto';
    $('cobro-panel-items').hidden = modo !== 'items';
}

async function cargarCuenta() {
    const ordenId = estado.ordenId;
    const res = await authFetch(`/ordenes/${ordenId}/cuenta`);
    if (!estado || estado.ordenId !== ordenId) return;
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        mostrarError(err.message || 'No se pudo leer la cuenta de la orden.');
        return;
    }
    estado.cuenta = await res.json();
    estado.seleccion = nuevaSeleccion();
    pintarResumen();
    pintarDescuentos();
    pintarItems();
    pintarCobros();
    await actualizarACobrar();
}

function pintarResumen() {
    const { cuenta } = estado;
    $('cobro-total').textContent = textoBs(aCentavos(cuenta.total));
    $('cobro-pagado').textContent = textoBs(aCentavos(cuenta.pagado));
    $('cobro-falta').textContent = textoBs(aCentavos(cuenta.falta));
}

// Los descuentos de la orden, tal como los calculó el servidor (lista_descuentos de la cuenta). Cada uno dice
// a qué se aplica; un canje trae el número y las monedas (#251). textContent: nada se interpreta como HTML.
function pintarDescuentos() {
    const lista = $('cobro-descuentos');
    lista.replaceChildren();
    const { cuenta } = estado;
    const descuentos = cuenta.lista_descuentos ?? [];
    lista.hidden = descuentos.length === 0;
    for (const descuento of descuentos) {
        const li = document.createElement('li');
        const alcance = descuento.item ? nombreDeLinea(cuenta, descuento.item) : 'toda la cuenta';
        li.textContent = `${textoDescuento(descuento)} (${alcance}): ${textoDescontado(descuento)}`;
        lista.appendChild(li);
    }
}

function pintarItems() {
    const contenedor = $('cobro-items');
    contenedor.replaceChildren();
    const lineas = [
        ...estado.cuenta.productos.map((l) => ({ ...l, tipo: 'productos' })),
        ...estado.cuenta.juegos.map((l) => ({ ...l, tipo: 'juegos' }))
    ];
    for (const linea of lineas) {
        const fila = document.createElement('div');
        fila.className = 'cobro-item';
        const nombre = document.createElement('span');
        nombre.textContent = `${linea.nombre} · ${textoBs(aCentavos(linea.precio_unitario))}`;
        fila.appendChild(nombre);

        if (linea.pendientes === 0) {
            const pagado = document.createElement('span');
            pagado.className = 'cobro-item-pagado';
            pagado.textContent = `${linea.cantidad} pagado(s)`;
            fila.appendChild(pagado);
        } else {
            const selector = document.createElement('select');
            selector.setAttribute('aria-label', `Unidades de ${linea.nombre}`);
            for (let n = 0; n <= linea.pendientes; n++) selector.add(new Option(`${n} de ${linea.pendientes}`, n));
            selector.onchange = () => {
                estado.seleccion[linea.tipo].set(linea.id, Number(selector.value));
                actualizarACobrar();
            };
            fila.appendChild(selector);
        }
        contenedor.appendChild(fila);
        // El descuento propio de la línea, debajo de ella (#251)
        for (const descuento of descuentosDeLinea(
            estado.cuenta.lista_descuentos,
            linea.tipo === 'juegos' ? 'juego' : 'producto',
            linea.id
        )) {
            const detalle = document.createElement('small');
            detalle.className = 'cobro-item-descuento';
            detalle.textContent = `${textoDescuento(descuento)}: ${textoDescontado(descuento)}`;
            contenedor.appendChild(detalle);
        }
    }
}

function pintarCobros() {
    const lista = $('cobro-lista');
    lista.replaceChildren();
    const { cobros } = estado.cuenta;
    $('cobro-lista-wrap').hidden = cobros.length === 0;
    const puedeAnular = ROLES_QUE_ANULAN.includes(localStorage.getItem('usuario_rol'));

    for (const cobro of cobros) {
        const li = document.createElement('li');
        const texto = document.createElement('span');
        const detalle = cobro.pagos.map((p) => `${p.tipo} ${textoBs(aCentavos(p.monto))}`).join(' + ');
        texto.textContent = `${horaLocal(cobro.fecha)} · ${textoBs(aCentavos(cobro.monto))} (${detalle})`;
        li.appendChild(texto);

        if (puedeAnular) {
            const boton = document.createElement('button');
            boton.type = 'button';
            boton.className = 'btn-anular-cobro';
            boton.textContent = 'Anular';
            // Dos clics: el primero pide confirmar (sin window.confirm, que bloquea la página)
            boton.onclick = () => {
                if (boton.dataset.confirmar !== 'si') {
                    boton.dataset.confirmar = 'si';
                    boton.textContent = '¿Anular?';
                    return;
                }
                void trabajando(boton, () => anular(cobro.id));
            };
            li.appendChild(boton);
        }
        lista.appendChild(li);
    }
}

const sinFalta = () => aCentavos(estado.cuenta.falta) <= aCentavos(estado.cuenta.tolerancia);

const montoSupera = () => estado.modo === 'monto' && aCentavos($('cobro-monto').value) > aCentavos(estado.cuenta.falta);

// Lo que corresponde cobrar a esta persona según el modo. En "por ítems" lo calcula el servidor.
async function actualizarACobrar() {
    if (!estado?.cuenta) return;
    mostrarError('');
    const { cuenta, modo } = estado;
    const consulta = ++estado.consulta;

    if (modo === 'todo') {
        estado.aCobrar = cuenta.falta;
    } else if (modo === 'monto') {
        const monto = aCentavos($('cobro-monto').value);
        estado.aCobrar = montoSupera() ? 0 : monto / 100;
    } else {
        const query = seleccionComoQuery(estado.seleccion);
        estado.aCobrar = 0;
        if (query) {
            // Mientras el servidor calcula, el monto que se ve es el de la selección anterior
            $('btn-confirm-payment').disabled = true;
            const res = await authFetch(`/ordenes/${estado.ordenId}/cuenta?${query}`);
            if (!estado || consulta !== estado.consulta) return; // llegó otra selección mientras tanto
            const cuerpo = await res.json().catch(() => ({}));
            if (!res.ok) {
                mostrarError(cuerpo.message || 'No se pudo calcular lo que paga esta selección.');
                if (CODIGOS_QUE_RECARGAN.includes(cuerpo.codigo)) await cargarCuenta();
                return;
            }
            estado.aCobrar = cuerpo.seleccion.a_cobrar;
        }
    }
    $('payment-total-display').textContent = textoBs(aCentavos(estado.aCobrar));
    recalcular();
}

function recalcular() {
    if (!estado?.cuenta) return;
    const boton = $('btn-confirm-payment');

    // Lo que falta ya está dentro de la tolerancia (RN-07): se cierra sin registrar un pago
    if (estado.modo === 'todo' && sinFalta()) {
        $('cobro-panel-pago').hidden = true;
        boton.textContent = 'Cerrar cuenta';
        boton.disabled = false;
        return;
    }
    $('cobro-panel-pago').hidden = false;

    // Por ítems y "todo lo que falta" aceptan la tolerancia; un monto escrito se paga entero
    const tolerancia = estado.modo === 'monto' ? 0 : estado.cuenta.tolerancia;
    const r = campos.calcular({ aCobrar: estado.aCobrar, tolerancia });
    estado.pago = r;
    boton.textContent = textoConfirmar(r);
    $('cobro-efectivo-registrar').textContent = textoBs(r.efectivo);
    $('payment-change-display').textContent = textoBs(r.vuelto);
    $('payment-change-display').classList.toggle('vuelto-positivo', r.vuelto > 0);
    $('payment-change-display').classList.toggle('vuelto-cero', r.vuelto <= 0);

    if (montoSupera()) {
        // Sin este mensaje, los campos quedarían vacíos sin decir por qué
        mostrarError(`El monto supera lo que falta (${textoBs(aCentavos(estado.cuenta.falta))}).`);
    } else if (r.qrSupera) {
        mostrarError(
            `El QR supera lo que corresponde: devuelva ${textoBs(r.devolverQR)} aparte y registre QR ` +
                `${textoBs(aCentavos(estado.aCobrar))} (RN-14).`
        );
    } else if (r.pagos.length > 0 && !r.puedeConfirmar) {
        mostrarError(`Monto insuficiente: faltan ${textoBs(r.faltante)}.`);
    } else {
        mostrarError('');
    }
    boton.disabled = !r.puedeConfirmar || aCentavos(estado.aCobrar) === 0;
}

async function confirmar() {
    if (!estado?.cuenta) return;
    const boton = $('btn-confirm-payment');
    const cerrarSinPago = estado.modo === 'todo' && sinFalta();
    const cuerpo = cuerpoDelCobro({
        pagos: cerrarSinPago ? [] : estado.pago?.pagos || [],
        seleccion: estado.seleccion,
        porItems: estado.modo === 'items',
        clave: estado.clave
    });
    const vuelto = cerrarSinPago ? 0 : estado.pago?.vuelto || 0;

    boton.disabled = true;
    boton.setAttribute('aria-busy', 'true');
    try {
        const res = await authFetch(`/ordenes/${estado.ordenId}/cobros`, {
            method: 'POST',
            body: JSON.stringify(cuerpo)
        });
        const datos = await res.json().catch(() => ({}));
        if (!res.ok) {
            mostrarError(datos.message || 'No se pudo registrar el cobro.');
            // CLAVE_USADA: un intento anterior sin respuesta sí se registró, con otros datos. La cuenta
            // recargada lo muestra; el siguiente cobro va con otra clave
            if (datos.codigo === 'CLAVE_USADA') estado.clave = generarClave();
            if (CODIGOS_QUE_RECARGAN.includes(datos.codigo)) {
                await cargarCuenta();
                // La recarga limpia el mensaje y sugiere el monto nuevo: hay que decir por qué cambió
                mostrarError(datos.message || 'No se pudo registrar el cobro.');
            } else boton.disabled = false;
            return;
        }
        estado.clave = generarClave(); // registrado (o ya lo estaba): el siguiente cobro es otro
        const conVuelto = vuelto > 0 ? ` Vuelto: ${textoBs(vuelto)}.` : '';
        // #382: una orden con entrada por persona no da Dragomonedas
        if (datos.cobro && datos.cuenta.dragomonedas.permitidas) {
            void import('./puntosTrasCobro.js')
                .then(({ abrirPuntosTrasCobro }) =>
                    abrirPuntosTrasCobro(datos.cobro.id, `${datos.message}${conVuelto}`, Boolean(conVuelto))
                )
                .catch((error) => console.error('No se pudo abrir Asignar Dragomonedas:', error));
        }
        if (datos.cuenta.estado === 'COBRADA') {
            const { acciones } = estado;
            cerrarModalCobro();
            acciones.alCobrar?.(`${datos.message}${conVuelto}`);
            return;
        }
        // Cobro parcial: el modal sigue abierto para la siguiente persona
        limpiarPago();
        estado.acciones.alCambiar?.();
        await cargarCuenta();
        mostrarAviso(`${datos.message}${conVuelto} Siguiente persona.`);
    } catch {
        mostrarError('Error de conexión con el servidor.');
        boton.disabled = false;
    } finally {
        boton.removeAttribute('aria-busy');
    }
}

async function anular(cobroId) {
    const res = await authFetch(`/ordenes/${estado.ordenId}/cobros/${cobroId}`, { method: 'DELETE' });
    const datos = await res.json().catch(() => ({}));
    if (!res.ok) {
        mostrarError(datos.message || 'No se pudo anular el cobro.');
        return;
    }
    estado.acciones.alCambiar?.();
    await cargarCuenta();
    mostrarAviso('Cobro anulado.');
}
