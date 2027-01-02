// Ventana de cobro del POS (#36, RF-18, RF-20, #436). Reemplaza a "Finalizar Cobro", que leía el total del texto
// de la pantalla y mandaba todo a POST /ordenes/:id/finalizar (P10).
// - Al abrirse pide GET /ordenes/:id/cuenta: total, pagado, falta, ítems con unidades pendientes,
//   cobros y la tolerancia. Nada de dinero sale del DOM.
// - Tres formas de cobrar a una persona: todo lo que falta, un monto, o las unidades que consumió
//   (el servidor calcula lo que paga esa selección: ?productos=…&juegos=…).
// - El efectivo aparece con lo que corresponde pagar y el resto pasa solo a QR (RF-71, js/camposPago.js).
//   Las cuentas están en js/cobro.js (centavos) y los textos en js/ventanaCobro.js; los dos sin DOM, con pruebas.
// - Después de un cobro parcial la ventana sigue abierta con la cuenta nueva (siguiente persona).
import { authFetch } from '../api.js';
import { textoDinero, trabajando } from '../utils.js';
import {
    aCentavos,
    cuerpoDelCobro,
    faltaParaCobrar,
    seleccionComoQuery,
    textoBs,
    textoConfirmar,
    textoSoloLoQueFalta
} from '../cobro.js';
import { crearCamposDePago } from '../camposPago.js';
import { generarClave } from '../puntos.js';
import { descuentosDeLinea } from '../descuento.js';
import {
    datosDelCobro,
    textoDescuentoDeLinea,
    textoNadaPorCobrar,
    textoPrecio,
    textoReparto,
    textosDeDescuentos
} from '../ventanaCobro.js';
import { abrirDialogoDescuento } from './descuento.js';
import { prepararDialogo } from './dialogo.js';

const ROLES_QUE_ANULAN = ['ADMIN', 'CAJERO']; // pagos.anular; la protección real es la del servidor
const CODIGOS_QUE_RECARGAN = ['PAGO_SUPERA', 'ITEM_YA_PAGADO', 'PAGO_INSUFICIENTE', 'CLAVE_USADA'];
const SIN_CONEXION = 'Error de conexión con el servidor.';
const SIN_CUENTA = 'No se pudo leer la cuenta: cierra esta ventana y vuelve a tocar Cobrar.';

let estado = null;
let campos = null; // los campos Efectivo y QR

const $ = (id) => document.getElementById(id);

const crear = (etiqueta, clase = '', texto = '') => {
    const el = document.createElement(etiqueta);
    if (clase) el.className = clase;
    el.textContent = texto;
    return el;
};

const mostrarMensaje = (mensaje, esAviso) => {
    const el = $('payment-error-msg');
    el.textContent = mensaje || '';
    el.hidden = !mensaje;
    el.classList.toggle('cobro-mensaje-ok', esAviso);
};
const mostrarError = (mensaje) => mostrarMensaje(mensaje, false);
const mostrarAviso = (mensaje) => mostrarMensaje(mensaje, true);

// Qué falta para poder cobrar, encima del botón apagado. Va aparte del mensaje del servidor: no lo tapa.
const mostrarMotivo = (motivo) => {
    const el = $('cobro-motivo');
    el.textContent = motivo?.texto ?? '';
    el.hidden = !motivo;
    el.classList.toggle('cobro-motivo-error', Boolean(motivo?.error));
};

const nuevaSeleccion = () => ({ productos: new Map(), juegos: new Map() });

/**
 * @param {number} ordenId
 * @param {{ mesa: string, alCobrar: Function, alCambiar: Function }} acciones  mesa: su nombre, para el título;
 *        alCobrar: la orden quedó cobrada; alCambiar: cambió lo pagado (cobro parcial o anulado)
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
        pago: null,
        consulta: 0,
        enviando: false,
        clave: generarClave()
    };
    prepararEventos();
    $('cobro-titulo').textContent = acciones.mesa ? `Cobrar · ${acciones.mesa}` : 'Cobrar';
    limpiarPago();
    mostrarError('');
    elegirModo('todo');
    $('payment-modal').showModal();
    await cargarCuenta();
}

function cerrarModalCobro() {
    estado = null;
    $('payment-modal').close();
}

function prepararEventos() {
    const dialogo = prepararDialogo($('payment-modal'), { puedeCerrar: () => !estado?.enviando });
    // close llega un instante después de cerrar: si mientras tanto se abrió otra vez, ese estado es el nuevo
    dialogo.onclose = () => {
        if (!dialogo.open) estado = null;
    };
    for (const radio of radiosDeModo()) {
        radio.onchange = () => {
            elegirModo(radio.value);
            void actualizarACobrar();
        };
    }
    $('cobro-monto').oninput = () => actualizarACobrar();
    campos = crearCamposDePago({
        efectivo: $('input-pago-efectivo'),
        qr: $('input-pago-qr'),
        alCambiar: recalcular
    });
    $('btn-confirm-payment').onclick = confirmar;
    // #251: el mismo diálogo del POS; al aplicar, cambió el total: se avisa al POS y se recarga la cuenta
    $('btn-cobro-descuento').onclick = () => {
        if (!estado || estado.enviando) return;
        abrirDialogoDescuento({
            ordenId: estado.ordenId,
            mesa: estado.acciones.mesa,
            alAplicar: async () => {
                if (!estado) return;
                estado.acciones.alCambiar?.();
                await cargarCuenta();
            }
        });
    };
}

const radiosDeModo = () => document.querySelectorAll('#cobro-opciones [name="que-paga"]');

function limpiarPago() {
    campos.reiniciar();
    $('cobro-monto').value = '';
    pintarSinCuenta();
}

// Hasta que llegue la cuenta no hay nada que confirmar: el botón no muestra el monto anterior
function pintarSinCuenta() {
    mostrarMotivo(null);
    $('cobro-solo-falta').hidden = true;
    $('btn-confirm-payment').textContent = 'Cobrar';
    $('btn-confirm-payment').disabled = true;
}

function elegirModo(modo) {
    estado.modo = modo;
    for (const radio of radiosDeModo()) radio.checked = radio.value === modo;
    $('cobro-panel-monto').hidden = modo !== 'monto';
    $('cobro-panel-items').hidden = modo !== 'items';
}

/**
 * Pide la cuenta y vuelve a pintar todo. Mientras no llegue no hay cuenta ni pago guardados: si la lectura falla
 * después de un cobro que sí se registró, no queda un botón encendido con el monto anterior (cobraría dos veces).
 */
async function cargarCuenta() {
    const actual = estado;
    actual.cuenta = null;
    actual.pago = null;
    pintarSinCuenta();
    let cuenta;
    try {
        const res = await authFetch(`/ordenes/${actual.ordenId}/cuenta`);
        cuenta = await res.json();
        if (estado !== actual) return;
        if (!res.ok) {
            mostrarError(cuenta.message || 'No se pudo leer la cuenta de la orden.');
            return;
        }
    } catch {
        if (estado === actual) mostrarError(SIN_CUENTA);
        return;
    }
    actual.cuenta = cuenta;
    actual.seleccion = nuevaSeleccion();
    if (sinFalta()) elegirModo('todo');
    pintarResumen();
    pintarItems();
    pintarCobros();
    await actualizarACobrar();
}

function pintarResumen() {
    const { cuenta } = estado;
    $('cobro-falta').textContent = textoDinero(cuenta.falta);
    $('cobro-pagado').textContent = textoDinero(cuenta.pagado);
    $('cobro-maximo').textContent = `Como máximo ${textoDinero(cuenta.falta)}, que es lo que falta.`;

    // Los descuentos, tal como los calculó el servidor. textContent: nada se interpreta como HTML
    const descuentos = textosDeDescuentos(cuenta);
    $('cobro-descuentos').replaceChildren(...descuentos.map((texto) => crear('li', '', texto)));
    $('cobro-descuentos').hidden = descuentos.length === 0;

    // Lo que falta ya está dentro de la tolerancia (RN-07): solo queda cerrar la cuenta
    const nada = sinFalta();
    $('cobro-opciones').hidden = nada;
    $('cobro-panel-pago').hidden = nada;
    $('cobro-nada').hidden = !nada;
    $('cobro-nada-detalle').textContent = textoNadaPorCobrar(cuenta);
}

function pintarItems() {
    const { cuenta } = estado;
    const filas = [
        ...cuenta.productos.map((l) => filaDeItem(l, 'productos')),
        ...cuenta.juegos.map((l) => filaDeItem(l, 'juegos'))
    ];
    $('cobro-items').replaceChildren(...filas);
    const reparto = textoReparto(cuenta.lista_descuentos);
    $('cobro-reparto').textContent = reparto;
    $('cobro-reparto').hidden = !reparto;
}

function filaDeItem(linea, tipo) {
    const fila = crear('li');
    const nombre = crear('div', 'cobro-item-nombre', linea.nombre);
    nombre.append(crear('small', '', textoPrecio(linea)));
    // El descuento propio de la línea (#251)
    for (const descuento of descuentosDeLinea(
        estado.cuenta.lista_descuentos,
        tipo === 'juegos' ? 'juego' : 'producto',
        linea.id
    ))
        nombre.append(crear('small', 'cobro-item-descuento', textoDescuentoDeLinea(descuento)));
    fila.append(nombre);

    if (linea.pendientes === 0) {
        const pagado = crear('span', 'cobro-item-pagado');
        const icono = crear('i', 'fa-solid fa-check');
        icono.setAttribute('aria-hidden', 'true');
        pagado.append(icono, ' Ya pagado');
        fila.append(pagado);
        return fila;
    }

    const cantidad = crear('output');
    const boton = (clase, verbo, paso) => {
        const b = crear('button');
        b.type = 'button';
        b.setAttribute('aria-label', `${verbo} uno de ${linea.nombre}`);
        const icono = crear('i', `fa-solid ${clase}`);
        icono.setAttribute('aria-hidden', 'true');
        b.append(icono);
        b.onclick = () => {
            elegir(elegidas() + paso);
            // En el tope el botón se apaga y perdería el foco del teclado: pasa al otro
            if (b.disabled) (b === menos ? mas : menos).focus();
            void actualizarACobrar();
        };
        return b;
    };
    const elegidas = () => estado.seleccion[tipo].get(linea.id) ?? 0;
    const elegir = (n) => {
        estado.seleccion[tipo].set(linea.id, n);
        cantidad.textContent = `${n} de ${linea.pendientes}`;
        menos.disabled = n <= 0;
        mas.disabled = n >= linea.pendientes;
    };
    const menos = boton('fa-minus', 'Quitar', -1);
    const mas = boton('fa-plus', 'Agregar', 1);
    elegir(0);
    const paso = crear('div', 'cobro-paso');
    paso.append(menos, cantidad, mas);
    fila.append(paso);
    return fila;
}

function pintarCobros() {
    const { cobros } = estado.cuenta;
    const puedeAnular = ROLES_QUE_ANULAN.includes(localStorage.getItem('usuario_rol'));
    $('cobro-lista-wrap').hidden = cobros.length === 0;
    $('cobro-lista').replaceChildren(
        ...cobros.map((cobro) => {
            const { hora, pagos } = datosDelCobro(cobro);
            const li = crear('li');
            const texto = crear('span', '', `${hora} · `);
            pagos.forEach(({ monto, forma }, i) => {
                texto.append(i > 0 ? ' + ' : '', crear('b', '', monto), ` ${forma}`);
            });
            li.append(texto);
            if (puedeAnular) li.append(botonAnular(cobro.id, hora));
            return li;
        })
    );
}

// Dos toques: el primero pide confirmar (sin window.confirm, que bloquea la página)
function botonAnular(cobroId, hora) {
    const boton = crear('button', '', 'Anular');
    boton.type = 'button';
    boton.setAttribute('aria-label', `Anular el cobro de las ${hora}`);
    boton.onclick = () => {
        if (estado.enviando) return;
        if (boton.dataset.confirmar !== 'si') {
            boton.dataset.confirmar = 'si';
            boton.textContent = '¿Anular?';
            boton.setAttribute('aria-label', `¿Anular el cobro de las ${hora}? Toca otra vez para confirmar`);
            return;
        }
        void trabajando(boton, () => anular(cobroId));
    };
    return boton;
}

const sinFalta = () => aCentavos(estado.cuenta.falta) <= aCentavos(estado.cuenta.tolerancia);

// Lo que corresponde cobrar a esta persona según el modo. En "Lo que consumió" lo calcula el servidor.
async function actualizarACobrar() {
    if (!estado?.cuenta) return;
    mostrarError('');
    const actual = estado;
    const { cuenta, modo } = actual;
    const consulta = ++actual.consulta;

    if (modo === 'todo') {
        actual.aCobrar = sinFalta() ? 0 : cuenta.falta;
    } else if (modo === 'monto') {
        const monto = aCentavos($('cobro-monto').value);
        actual.aCobrar = monto < 0 || monto > aCentavos(cuenta.falta) ? 0 : monto / 100;
    } else {
        const query = seleccionComoQuery(actual.seleccion);
        actual.aCobrar = 0;
        if (query) {
            // Mientras el servidor calcula, el monto que se ve es el de la selección anterior
            $('btn-confirm-payment').disabled = true;
            let res;
            let cuerpo;
            try {
                res = await authFetch(`/ordenes/${actual.ordenId}/cuenta?${query}`);
                cuerpo = await res.json();
            } catch {
                if (estado === actual && consulta === actual.consulta) mostrarError(SIN_CONEXION);
                return;
            }
            if (estado !== actual || consulta !== actual.consulta) return; // llegó otra selección mientras tanto
            if (!res.ok) {
                if (CODIGOS_QUE_RECARGAN.includes(cuerpo.codigo)) await cargarCuenta();
                // Después de recargar, que borra el mensaje: hay que decir por qué cambió
                if (estado === actual) mostrarError(cuerpo.message || 'No se pudo calcular lo que paga esta persona.');
                return;
            }
            actual.aCobrar = cuerpo.seleccion.a_cobrar;
        }
    }
    const total = $('payment-total-display');
    total.textContent = textoDinero(actual.aCobrar);
    total.classList.toggle('cobro-cero', aCentavos(actual.aCobrar) === 0);
    recalcular();
}

function recalcular() {
    if (!estado?.cuenta) return;
    const boton = $('btn-confirm-payment');
    mostrarError('');
    const explica = textoSoloLoQueFalta({ ...estado.cuenta, modo: estado.modo, aCobrar: estado.aCobrar });
    $('cobro-solo-falta').textContent = explica;
    $('cobro-solo-falta').hidden = !explica;

    // Se cierra sin registrar un pago
    if (sinFalta()) {
        mostrarMotivo(null);
        boton.textContent = 'Cerrar cuenta';
        boton.disabled = false;
        return;
    }

    // Lo que consumió y "todo lo que falta" aceptan la tolerancia; un monto escrito se paga entero
    const { cuenta, modo, aCobrar, seleccion } = estado;
    const pago = campos.calcular({ aCobrar, tolerancia: modo === 'monto' ? 0 : cuenta.tolerancia });
    estado.pago = pago;
    $('cobro-efectivo-registrar').textContent = textoBs(pago.efectivo);
    $('payment-change-display').textContent = textoBs(pago.vuelto);
    $('payment-change-display').classList.toggle('cobro-cero', pago.vuelto === 0);

    const motivo = faltaParaCobrar({
        modo,
        falta: cuenta.falta,
        monto: $('cobro-monto').value,
        hayElegidos: seleccionComoQuery(seleccion) !== '',
        aCobrar,
        pago
    });
    mostrarMotivo(motivo);
    boton.textContent = motivo ? 'Cobrar' : textoConfirmar(pago);
    boton.disabled = Boolean(motivo);
}

async function confirmar() {
    const actual = estado;
    if (!actual?.cuenta || actual.enviando) return;
    const { acciones } = actual;
    const boton = $('btn-confirm-payment');
    const cerrarSinPago = sinFalta();
    const cuerpo = cuerpoDelCobro({
        pagos: cerrarSinPago ? [] : actual.pago?.pagos || [],
        seleccion: actual.seleccion,
        porItems: actual.modo === 'items',
        clave: actual.clave
    });
    const vuelto = cerrarSinPago ? 0 : actual.pago?.vuelto || 0;

    actual.enviando = true;
    boton.disabled = true;
    boton.setAttribute('aria-busy', 'true');
    let res;
    let datos;
    try {
        res = await authFetch(`/ordenes/${actual.ordenId}/cobros`, { method: 'POST', body: JSON.stringify(cuerpo) });
        datos = await res.json().catch(() => ({}));
        if (res.ok && !datos.cuenta) throw new Error('La respuesta del cobro llegó cortada');
    } catch {
        // No se sabe si el cobro llegó: se conserva la clave, y reintentar no cobra dos veces
        recalcular();
        mostrarError(SIN_CONEXION);
        return;
    } finally {
        actual.enviando = false;
        boton.removeAttribute('aria-busy');
    }

    if (!res.ok) {
        // CLAVE_USADA: un intento anterior sin respuesta sí se registró, con otros datos. La cuenta
        // recargada lo muestra; el siguiente cobro va con otra clave
        if (datos.codigo === 'CLAVE_USADA') actual.clave = generarClave();
        if (CODIGOS_QUE_RECARGAN.includes(datos.codigo)) await cargarCuenta();
        else recalcular();
        // Al final: recargar limpia el mensaje y sugiere el monto nuevo, y hay que decir por qué cambió
        if (estado === actual) mostrarError(datos.message || 'No se pudo registrar el cobro.');
        return;
    }

    actual.clave = generarClave(); // registrado (o ya lo estaba): el siguiente cobro es otro
    const conVuelto = vuelto > 0 ? ` Vuelto: ${textoBs(vuelto)}.` : '';
    // El foco sale del botón: un segundo Enter no puede cobrarle a la siguiente persona
    $('close-payment-modal').focus();
    // #382: una orden con entrada por persona no da Dragomonedas
    if (datos.cobro && datos.cuenta.dragomonedas.permitidas) {
        void import('./puntosTrasCobro.js')
            .then(({ abrirPuntosTrasCobro }) =>
                abrirPuntosTrasCobro(datos.cobro.id, {
                    vuelto,
                    mesaLibre: datos.cuenta.estado === 'COBRADA',
                    maxPorNumero: datos.cuenta.dragomonedas.max_por_numero
                })
            )
            .catch((error) => console.error('No se pudo abrir Dar Dragomonedas:', error));
    }
    if (datos.cuenta.estado === 'COBRADA') {
        cerrarModalCobro();
        acciones.alCobrar?.(`${datos.message}${conVuelto}`);
        return;
    }
    // Cobro parcial: la ventana sigue abierta para la siguiente persona
    limpiarPago();
    acciones.alCambiar?.();
    await cargarCuenta();
    if (estado !== actual) return;
    if (actual.cuenta) mostrarAviso(`${datos.message}${conVuelto} Siguiente persona.`);
    else mostrarError(`${datos.message}${conVuelto} ${SIN_CUENTA}`);
}

async function anular(cobroId) {
    const actual = estado;
    let res;
    let datos;
    try {
        res = await authFetch(`/ordenes/${actual.ordenId}/cobros/${cobroId}`, { method: 'DELETE' });
        datos = await res.json().catch(() => ({}));
    } catch {
        if (estado === actual) mostrarError(SIN_CONEXION);
        return;
    }
    if (!res.ok) {
        if (estado === actual) mostrarError(datos.message || 'No se pudo anular el cobro.');
        return;
    }
    actual.acciones.alCambiar?.();
    if (estado !== actual) return;
    await cargarCuenta();
    if (estado === actual && actual.cuenta) mostrarAviso('Cobro anulado.');
}
