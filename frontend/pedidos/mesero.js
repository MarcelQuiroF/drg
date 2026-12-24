import { escaparHTML, productoDisponible } from '../js/utils.js';
import { MESA_RESERVADA, textoReserva } from '../js/reservaMesa.js';
import {
    agregarProducto,
    borrarCarritos,
    cambiarCantidad,
    carritoVacio,
    cuerpoDelEnvio,
    envioIncierto,
    guardarCarrito,
    leerCarrito,
    MAX_COMENTARIO,
    ponerComentario,
    prepararEnvio,
    unidades
} from './carrito.js';
import {
    accionesDeEntrega,
    agruparMesas,
    avisosListos,
    bs,
    datosDeDescuento,
    edicionDeLinea,
    lineasDeOrden,
    listosPorComanda,
    nombreMesa,
    textoAvisoListos,
    TEXTO_MESA,
    ZONAS_PRODUCTO
} from './meseroLogica.js';
import { ESTADOS } from './logica.js';

const VIGENCIA_DESHACER = 5000;

// Pantalla del mesero (RF-65): mesas, orden de la mesa y nuevo pedido. Sin botones de cobro: el
// servidor tampoco lo permite con la sesión de la PWA (#200).
// ctx: raiz, dialogo, almacen, sesion(), pausar(), reanudar(retardo), redibujar(), avisar(texto, ms),
// avisarListos(texto), manejarError(error, actual), pedirApi(ruta, opciones)
export function crearMesero(ctx) {
    const { raiz, dialogo, almacen } = ctx;
    const formDescuento = dialogo.querySelector('form');
    const errorDescuento = dialogo.querySelector('[data-error]');
    const botonDescuento = formDescuento.querySelector('[data-aplicar]');

    function nuevoEstado() {
        return {
            pantalla: 'mesas',
            mesaId: null,
            orden: null,
            lineas: [],
            cuenta: null,
            pisos: null,
            mesas: [],
            ordenes: [],
            comandas: [],
            productos: null,
            carrito: carritoVacio(),
            deshacer: new Map(),
            zonaCatalogo: 'COCINA',
            busqueda: '',
            ocupado: false,
            descuentoPorConfirmar: null,
            quitando: null,
            // La reserva por la que se pregunta antes de abrir la mesa (#49)
            reservaPorConfirmar: null,
            cargada: null,
            htmlAnterior: null,
            htmlEnvio: null,
            esqueleto: false
        };
    }

    const pedir = (actual, ruta, datos, metodo) => ctx.pedirApi(ruta, { token: actual.token, datos, metodo });

    function iniciar(actual) {
        actual.mesero = nuevoEstado();
    }

    function ocultar(actual) {
        if (!actual?.mesero) return;
        actual.mesero.cargada = null;
        actual.mesero.htmlAnterior = null;
        actual.mesero.esqueleto = false;
        raiz.replaceChildren();
    }

    function cerrarSesion() {
        borrarCarritos(almacen);
        raiz.replaceChildren();
    }

    function irA(actual, pantalla, cambios = {}) {
        const m = actual.mesero;
        ctx.pausar();
        Object.assign(m, cambios, {
            pantalla,
            quitando: null,
            reservaPorConfirmar: null,
            cargada: null,
            htmlAnterior: null,
            esqueleto: false
        });
        raiz.replaceChildren();
        actual.cargada = false;
        ctx.redibujar();
        ctx.reanudar(0);
    }

    async function consultar(actual, pedirConsulta, vigente) {
        const m = actual.mesero;
        const { pantalla, mesaId } = m;
        const { dia_abierto: abierto, comandas } = await pedirConsulta('/comandas');
        if (!vigente()) return abierto;
        if (!abierto) return false;
        const avisos = avisosListos(m.listosPrevios, comandas);
        m.listosPrevios = listosPorComanda(comandas);
        m.comandas = comandas;
        if (avisos.length) ctx.avisarListos(textoAvisoListos(avisos));

        if (pantalla === 'mesas') {
            const [pisos, mesas, ordenes] = await Promise.all([
                m.pisos ?? pedirConsulta('/pisos?activo=true'),
                pedirConsulta('/mesas?activo=true'),
                pedirConsulta('/ordenes')
            ]);
            if (!vigente() || m.pantalla !== pantalla) return abierto;
            Object.assign(m, { pisos, mesas, ordenes });
        } else if (pantalla === 'orden') {
            const ordenes = await pedirConsulta(`/ordenes?mesa_id=${Number(mesaId)}`);
            const orden = ordenes[0] ?? null;
            const [items, cuenta] = orden
                ? await Promise.all([
                      pedirConsulta(`/ordenes-productos?orden_id=${Number(orden.id)}`),
                      pedirConsulta(`/ordenes/${Number(orden.id)}/cuenta`)
                  ])
                : [[], null];
            if (!vigente() || m.pantalla !== pantalla || m.mesaId !== mesaId) return abierto;
            Object.assign(m, { orden, lineas: lineasDeOrden(items), cuenta });
        } else if (pantalla === 'pedido' && !m.productos) {
            const productos = await pedirConsulta('/productos');
            if (!vigente() || m.pantalla !== pantalla) return abierto;
            m.productos = productos.filter(productoDisponible);
        }
        m.cargada = pantalla;
        return abierto;
    }

    // ---- Dibujo -------------------------------------------------------------------------

    function conservarFoco(dibujar) {
        const activo = raiz.contains(document.activeElement) ? document.activeElement : null;
        const { accion, id, indice } = activo?.dataset ?? {};
        dibujar();
        if (!accion) return;
        const candidatos = [...raiz.querySelectorAll('[data-accion]')];
        candidatos
            .find((nodo) => nodo.dataset.accion === accion && nodo.dataset.id === id && nodo.dataset.indice === indice)
            ?.focus();
    }

    function etiquetasDeMesa({ listo, pendiente, preparando }) {
        const etiquetas = [];
        if (listo) etiquetas.push(`${listo} ${listo === 1 ? 'listo' : 'listos'}`);
        if (pendiente) etiquetas.push(`${pendiente} pendientes`);
        if (preparando) etiquetas.push(`${preparando} en preparación`);
        return etiquetas;
    }

    function mesasHTML(m) {
        const grupos = agruparMesas(m.pisos, m.mesas, m.ordenes, m.comandas);
        if (!grupos.length) return '<p>No hay mesas activas.</p>';
        const contenidoHTML = grupos
            .map(({ piso, mesas }) => {
                const tarjetasHTML = mesas
                    .map((item) => {
                        const etiquetasHTML = etiquetasDeMesa(item)
                            .map((texto) => `<span class="meseroEtiqueta">${escaparHTML(texto)}</span>`)
                            .join('');
                        return `<button type="button" class="meseroMesa" data-accion="mesa"
                            data-id="${Number(item.mesa.id)}" data-estado="${escaparHTML(item.estado)}">
                            <strong>${escaparHTML(nombreMesa(item.mesa))}</strong>
                            <span>${escaparHTML(TEXTO_MESA[item.estado])}</span>
                            ${etiquetasHTML}
                        </button>`;
                    })
                    .join('');
                return `<section class="meseroPiso" aria-label="${escaparHTML(piso.nombre)}">
                    <h3>${escaparHTML(piso.nombre)}</h3>
                    <div class="meseroMesas">${tarjetasHTML}</div>
                </section>`;
            })
            .join('');
        return `<h2>Mesas</h2>${contenidoHTML}`;
    }

    function nombreMesaActual(m) {
        const mesa = m.mesas.find(({ id }) => id === m.mesaId) ?? m.orden?.Mesa;
        return nombreMesa(mesa);
    }

    function lineaOrdenHTML(actual, linea) {
        const m = actual.mesero;
        const desactivadoHTML = actual.bloqueada || m.ocupado ? 'disabled' : '';
        const contadoresHTML = Object.entries(ESTADOS)
            .map(([clave, texto]) => `<div><dt>${escaparHTML(texto)}</dt><dd>${escaparHTML(linea[clave])}</dd></div>`)
            .join('');
        const comentarioHTML = linea.comentario
            ? `<p class="pedidosComentario"><strong>Comentario</strong> ${escaparHTML(linea.comentario)}</p>`
            : '';
        const botonesHTML = accionesDeEntrega(linea, m.deshacer.get(linea.id))
            .map(({ texto, cantidad, deshacer }) => {
                const clase = deshacer ? 'btn-secondary' : 'btn-primary';
                return `<button type="button" class="${escaparHTML(clase)}" data-accion="entregar"
                    data-id="${Number(linea.id)}" data-deshacer="${escaparHTML(deshacer)}"
                    ${desactivadoHTML}>${escaparHTML(texto)} · ${escaparHTML(cantidad)}</button>`;
            })
            .join('');
        const { puedeBajar, puedeSubir, puedeQuitar } = edicionDeLinea(linea);
        const bajarHTML = desactivadoHTML || !puedeBajar ? 'disabled' : '';
        const subirHTML = desactivadoHTML || !puedeSubir ? 'disabled' : '';
        const nombreHTML = escaparHTML(linea.nombre);
        const cantidadHTML = `<span class="meseroCantidad">
                <button type="button" class="btn-secondary" data-accion="bajar" data-id="${Number(linea.id)}"
                    aria-label="Quitar uno de ${nombreHTML}" ${bajarHTML}>−</button>
                <output>${escaparHTML(linea.cantidad)}</output>
                <button type="button" class="btn-secondary" data-accion="subir" data-id="${Number(linea.id)}"
                    aria-label="Agregar uno de ${nombreHTML}" ${subirHTML}>+</button>
            </span>`;
        let quitarHTML = '';
        if (puedeQuitar && m.quitando === linea.id) {
            quitarHTML = `<button type="button" class="btn-primary" data-accion="quitar-si" data-id="${Number(linea.id)}"
                    ${desactivadoHTML}>Confirmar: quitar ${nombreHTML}</button>
                <button type="button" class="btn-secondary" data-accion="quitar-no" data-id="${Number(linea.id)}"
                    ${desactivadoHTML}>Cancelar</button>`;
        } else if (puedeQuitar) {
            quitarHTML = `<button type="button" class="btn-secondary" data-accion="quitar" data-id="${Number(linea.id)}"
                    ${desactivadoHTML}>Quitar</button>`;
        }
        return `<div class="pedidosLinea">
            <h4>${nombreHTML}</h4>
            ${cantidadHTML}
            ${comentarioHTML}
            <dl class="pedidosContadores">${contadoresHTML}</dl>
            <div class="pedidosAcciones">${botonesHTML}${quitarHTML}</div>
        </div>`;
    }

    function ordenHTML(actual) {
        const m = actual.mesero;
        const titulo = nombreMesaActual(m);
        const cabeceraHTML = `<div class="meseroCabecera">
            <button type="button" class="btn-secondary" data-accion="volver">← Mesas</button>
            <h2>${escaparHTML(titulo)}</h2>
        </div>`;
        if (!m.orden && m.reservaPorConfirmar) {
            const desactivadoHTML = actual.bloqueada || m.ocupado ? 'disabled' : '';
            return `${cabeceraHTML}
                <div class="pedidosTarjeta pedidosLinea">
                    <p role="alert"><strong>Mesa reservada.</strong> ${escaparHTML(textoReserva(m.reservaPorConfirmar))}</p>
                    <p>Si es otra persona, cancela y elige otra mesa.</p>
                    <div class="pedidosAcciones">
                        <button type="button" class="btn-primary" data-accion="reserva-si"
                            ${desactivadoHTML}>Es el cliente de la reserva</button>
                        <button type="button" class="btn-secondary" data-accion="volver">Cancelar</button>
                    </div>
                </div>`;
        }
        if (!m.orden) {
            return `${cabeceraHTML}<p>La mesa está libre.</p>
                <button type="button" class="btn-primary" data-accion="abrir"
                    ${actual.bloqueada || m.ocupado ? 'disabled' : ''}>Abrir mesa y tomar pedido</button>`;
        }
        const lineasHTML = m.lineas.length
            ? m.lineas.map((linea) => lineaOrdenHTML(actual, linea)).join('')
            : '<p class="pedidosLinea">Todavía no hay pedidos en esta mesa.</p>';
        const cuenta = m.cuenta;
        const parcialHTML =
            cuenta?.estado === 'PARCIAL' ? '<p role="note">Esta mesa ya tiene un cobro parcial en la caja.</p>' : '';
        const cuentaHTML = cuenta
            ? `<dl class="meseroCuenta">
                <div><dt>Subtotal</dt><dd>${escaparHTML(bs(cuenta.subtotal))}</dd></div>
                <div><dt>Descuentos</dt><dd>${escaparHTML(bs(cuenta.descuentos))}</dd></div>
                <div><dt>Total</dt><dd>${escaparHTML(bs(cuenta.total))}</dd></div>
            </dl>${parcialHTML}`
            : '';
        const sinEnviar = unidades(leerCarrito(almacen, m.mesaId));
        const sinEnviarHTML = sinEnviar
            ? `<p role="note">Tienes ${escaparHTML(sinEnviar)} unidades sin enviar en esta mesa.</p>`
            : '';
        const bloqueoHTML = actual.bloqueada || m.ocupado ? 'disabled' : '';
        return `${cabeceraHTML}
            <article class="pedidosTarjeta">${lineasHTML}</article>
            ${cuentaHTML}${sinEnviarHTML}
            <div class="pedidosAcciones">
                <button type="button" class="btn-primary" data-accion="pedido">Agregar pedido</button>
                <button type="button" class="btn-secondary" data-accion="descuento" ${bloqueoHTML}>Aplicar descuento</button>
            </div>`;
    }

    function esqueletoPedido(m) {
        const pestanasHTML = Object.entries(ZONAS_PRODUCTO)
            .map(
                ([zona, texto]) =>
                    `<button type="button" class="btn-secondary" data-accion="zona" data-id="${escaparHTML(zona)}">${escaparHTML(texto)}</button>`
            )
            .join('');
        raiz.innerHTML = `<div class="meseroCabecera">
                <button type="button" class="btn-secondary" data-accion="orden">← Orden</button>
                <h2>Nuevo pedido · ${escaparHTML(nombreMesaActual(m))}</h2>
            </div>
            <div class="pedidosAcciones" id="meseroPestanas">${pestanasHTML}</div>
            <div class="form-group">
                <label for="meseroBuscar">Buscar producto</label>
                <input id="meseroBuscar" type="search" autocomplete="off" value="${escaparHTML(m.busqueda)}">
            </div>
            <div id="meseroProductos" class="meseroProductos"></div>
            <section class="meseroCarrito" aria-labelledby="meseroTituloCarrito">
                <h3 id="meseroTituloCarrito">Pedido por enviar</h3>
                <div id="meseroLineas"></div>
                <p id="meseroEnvioEstado" role="status"></p>
                <div class="pedidosAcciones" id="meseroEnvio"></div>
            </section>`;
        m.esqueleto = true;
        m.htmlEnvio = null;
    }

    function dibujarProductos(m) {
        const contenedor = raiz.querySelector('#meseroProductos');
        if (!contenedor) return;
        for (const boton of raiz.querySelectorAll('#meseroPestanas button')) {
            boton.setAttribute('aria-pressed', String(boton.dataset.id === m.zonaCatalogo));
        }
        const texto = m.busqueda.trim().toLowerCase();
        const lista = (m.productos ?? []).filter(
            (producto) =>
                String(producto.zona).toUpperCase() === m.zonaCatalogo && producto.nombre.toLowerCase().includes(texto)
        );
        const desactivadoHTML = m.carrito.envio ? 'disabled' : '';
        contenedor.innerHTML = lista.length
            ? lista
                  .map(
                      (producto) => `<button type="button" class="meseroProducto" data-accion="producto"
                        data-id="${Number(producto.id)}" ${desactivadoHTML}>
                        <span>${escaparHTML(producto.nombre)}</span>
                        <strong>${escaparHTML(bs(producto.precio))}</strong>
                    </button>`
                  )
                  .join('')
            : '<p>No hay productos para mostrar.</p>';
    }

    function dibujarCarrito(actual) {
        const m = actual.mesero;
        const contenedor = raiz.querySelector('#meseroLineas');
        if (!contenedor) return;
        const bloqueado = Boolean(m.carrito.envio);
        const desactivadoHTML = bloqueado ? 'disabled' : '';
        conservarFoco(() => {
            contenedor.innerHTML = m.carrito.lineas.length
                ? m.carrito.lineas
                      .map(
                          (linea, indice) => `<article class="meseroLineaCarrito">
                            <div class="meseroLineaCabecera">
                                <strong>${escaparHTML(linea.nombre)}</strong>
                                <span class="meseroCantidad">
                                    <button type="button" class="btn-secondary" data-accion="menos"
                                        data-indice="${Number(indice)}" aria-label="Quitar uno de ${escaparHTML(linea.nombre)}"
                                        ${desactivadoHTML}>−</button>
                                    <output>${escaparHTML(linea.cantidad)}</output>
                                    <button type="button" class="btn-secondary" data-accion="mas"
                                        data-indice="${Number(indice)}" aria-label="Agregar uno de ${escaparHTML(linea.nombre)}"
                                        ${desactivadoHTML}>+</button>
                                </span>
                            </div>
                            <label>Comentario
                                <input data-campo="comentario" data-indice="${Number(indice)}" maxlength="${Number(MAX_COMENTARIO)}"
                                    value="${escaparHTML(linea.comentario)}" ${desactivadoHTML}>
                            </label>
                        </article>`
                      )
                      .join('')
                : '<p>Toca un producto para agregarlo.</p>';
        });
        dibujarEnvio(actual);
    }

    function dibujarEnvio(actual) {
        const m = actual.mesero;
        const estado = raiz.querySelector('#meseroEnvioEstado');
        const acciones = raiz.querySelector('#meseroEnvio');
        if (!estado || !acciones) return;
        const sinSenal = actual.bloqueada;
        const total = unidades(m.carrito);
        const incierto = Boolean(m.carrito.envio);
        let mensaje = '';
        if (m.enviando) mensaje = 'Enviando…';
        else if (incierto) {
            mensaje = m.mensajeEnvio || 'No sabemos si llegó. Reintenta: no se duplica. Si prefieres, revisa la orden.';
        } else if (sinSenal) mensaje = 'Sin conexión: no se puede enviar todavía.';
        else mensaje = m.mensajeEnvio || '';
        if (estado.textContent !== mensaje) estado.textContent = mensaje;
        const desactivadoHTML = m.enviando || sinSenal || (!incierto && !total) ? 'disabled' : '';
        const textoEnvio = incierto ? 'Reintentar el envío' : `Enviar a cocina · ${total}`;
        const bloqueoDescartarHTML = m.enviando ? 'disabled' : '';
        const descartarHTML = incierto
            ? `<button type="button" class="btn-secondary" data-accion="descartar" ${bloqueoDescartarHTML}>
                Descartar y revisar la orden</button>`
            : '';
        const contenidoHTML = `<button type="button" class="btn-primary" data-accion="enviar" ${desactivadoHTML}>
            ${escaparHTML(textoEnvio)}</button>${descartarHTML}`;
        if (m.htmlEnvio !== contenidoHTML) {
            acciones.innerHTML = contenidoHTML;
            m.htmlEnvio = contenidoHTML;
        }
    }

    function dibujarPedido(actual) {
        const m = actual.mesero;
        if (!m.esqueleto) {
            esqueletoPedido(m);
            dibujarProductos(m);
            dibujarCarrito(actual);
        } else dibujarEnvio(actual);
    }

    function dibujar(actual) {
        const m = actual.mesero;
        if (m.cargada !== m.pantalla) return;
        if (m.pantalla === 'pedido') return dibujarPedido(actual);
        const contenidoHTML = m.pantalla === 'orden' ? ordenHTML(actual) : mesasHTML(m);
        if (contenidoHTML === m.htmlAnterior) return;
        conservarFoco(() => {
            raiz.innerHTML = contenidoHTML;
        });
        m.htmlAnterior = contenidoHTML;
    }

    // ---- Acciones -----------------------------------------------------------------------

    function guardar(actual) {
        const m = actual.mesero;
        guardarCarrito(almacen, m.mesaId, m.carrito);
    }

    async function ejecutar(actual, tarea) {
        const m = actual.mesero;
        ctx.pausar();
        m.ocupado = true;
        ctx.redibujar();
        try {
            await tarea();
        } finally {
            if (ctx.sesion() === actual) {
                m.ocupado = false;
                ctx.redibujar();
                ctx.reanudar(0);
            }
        }
    }

    // `reservaId`: la reserva que el mesero confirmó. Sin ella, si la mesa está reservada el servidor no abre nada y
    // la pantalla pregunta (RF-06, #49).
    async function abrirMesa(actual, reservaId = null) {
        const m = actual.mesero;
        await ejecutar(actual, async () => {
            try {
                const { orden } = await pedir(actual, '/ordenes', {
                    mesa_id: m.mesaId,
                    ...(reservaId ? { reserva_id: reservaId } : {})
                });
                if (ctx.sesion() !== actual) return;
                m.orden = orden;
                irAPedido(actual);
            } catch (error) {
                if (ctx.sesion() !== actual) return;
                m.reservaPorConfirmar = error.codigo === MESA_RESERVADA ? error.reserva : null;
                if (m.reservaPorConfirmar) return;
                if (error.codigo === 'RESERVA_CAMBIO') ctx.avisar(error.message, 8000);
                else if (error.estado === 409 && error.codigo !== 'DIA_CERRADO') {
                    ctx.avisar(`${error.message} Se muestra su orden.`, 6000);
                    m.htmlAnterior = null;
                } else ctx.manejarError(error, actual);
            }
        });
    }

    function irAPedido(actual) {
        const m = actual.mesero;
        irA(actual, 'pedido', {
            carrito: leerCarrito(almacen, m.mesaId),
            mensajeEnvio: '',
            busqueda: ''
        });
        if (m.productos) {
            // El catálogo ya se descargó: no hay nada que esperar.
            m.cargada = 'pedido';
            actual.cargada = true;
            ctx.redibujar();
        }
    }

    async function enviar(actual) {
        const m = actual.mesero;
        if (m.enviando || actual.bloqueada || !m.orden) return;
        const preparado = prepararEnvio(m.carrito);
        if (preparado.error) {
            m.mensajeEnvio = preparado.error;
            dibujarEnvio(actual);
            return;
        }
        m.carrito = preparado.carrito;
        guardar(actual);
        m.mensajeEnvio = '';
        m.enviando = true;
        ctx.pausar();
        dibujarCarrito(actual);
        dibujarProductos(m);
        const { envio } = m.carrito;
        try {
            const { repetido } = await pedir(actual, `/ordenes/${Number(m.orden.id)}/pedidos`, cuerpoDelEnvio(envio));
            if (ctx.sesion() !== actual) return;
            m.carrito = carritoVacio();
            guardar(actual);
            ctx.avisar(repetido ? 'Ese pedido ya estaba guardado.' : 'Pedido enviado a cocina.', 5000);
            m.enviando = false;
            irA(actual, 'orden');
        } catch (error) {
            if (ctx.sesion() !== actual) return;
            m.enviando = false;
            tratarErrorDeEnvio(actual, error, envio);
        } finally {
            if (ctx.sesion() === actual) {
                m.enviando = false;
                if (m.pantalla === 'pedido') {
                    dibujarCarrito(actual);
                    dibujarProductos(m);
                }
                ctx.reanudar(0);
            }
        }
    }

    function tratarErrorDeEnvio(actual, error, envio) {
        const m = actual.mesero;
        if (envioIncierto(error)) {
            m.mensajeEnvio = 'No sabemos si llegó. Reintenta: no se duplica. Si prefieres, revisa la orden.';
            return;
        }
        // Con cualquier otra respuesta el servidor no guardó nada: la clave ya no sirve.
        m.carrito = { ...m.carrito, envio: null };
        guardar(actual);
        if (error.estado === 409 && error.codigo === 'CLAVE_EN_USO') {
            m.mensajeEnvio = '';
            ctx.avisar('Esta clave ya se usó con otro pedido. Revisa la orden antes de enviar de nuevo.', 8000);
            irA(actual, 'orden');
        } else if (error.estado === 404 && error.codigo === 'PRODUCTO_NO_EXISTE') {
            const nombre = envio.lineas[error.linea]?.nombre ?? 'Un producto';
            m.mensajeEnvio = `${nombre} ya no está en el catálogo. Quítalo del pedido.`;
        } else if (error.estado === 400) {
            m.mensajeEnvio = error.message;
        } else if (error.estado === 404 || error.estado === 409) {
            if (error.codigo === 'DIA_CERRADO') ctx.manejarError(error, actual);
            else {
                ctx.avisar(error.message, 8000);
                irA(actual, 'mesas');
            }
        } else ctx.manejarError(error, actual);
    }

    async function entregar(actual, id, deshacer) {
        const m = actual.mesero;
        const linea = m.lineas.find((item) => item.id === id);
        const accion = linea && accionesDeEntrega(linea, m.deshacer.get(id)).find((a) => a.deshacer === deshacer);
        if (!accion) return;
        m.deshacer.delete(id);
        await ejecutar(actual, async () => {
            try {
                const { comanda } = await pedir(actual, `/comandas/${id}/entregar`, {
                    cantidad: accion.cantidad,
                    ...(deshacer ? { deshacer: true } : {})
                });
                if (ctx.sesion() !== actual) return;
                m.lineas = m.lineas.map((item) =>
                    item.id === id
                        ? {
                              ...item,
                              cantidad: comanda.cantidad,
                              pendiente: comanda.pendiente,
                              preparando: comanda.preparando,
                              listo: comanda.listo,
                              entregado: comanda.entregado
                          }
                        : item
                );
                if (!deshacer) {
                    const paso = { cantidad: accion.cantidad, vence: Date.now() + VIGENCIA_DESHACER };
                    m.deshacer.set(id, paso);
                    setTimeout(() => {
                        if (ctx.sesion() !== actual || m.deshacer.get(id) !== paso) return;
                        m.deshacer.delete(id);
                        ctx.redibujar();
                    }, VIGENCIA_DESHACER);
                }
            } catch (error) {
                if (ctx.sesion() !== actual) return;
                if (error.estado === 404 || (error.estado === 409 && error.codigo === 'COMANDA_CAMBIO')) {
                    ctx.avisar('La comanda cambió. Se actualiza la orden.', 5000);
                } else ctx.manejarError(error, actual);
            }
        });
    }

    // #211: "−", "+" y "Quitar" llaman a PUT y DELETE /ordenes-productos/:id. El servidor decide
    // (bloquea la orden y revisa preparación, cobros y descuentos); aquí solo se muestra su respuesta.
    async function editarLinea(actual, id, accion) {
        const m = actual.mesero;
        const linea = m.lineas.find((item) => item.id === id);
        if (!linea) return;
        m.quitando = null;
        await ejecutar(actual, async () => {
            try {
                if (accion === 'quitar') await pedir(actual, `/ordenes-productos/${id}`, undefined, 'DELETE');
                else {
                    const cantidad = linea.cantidad + (accion === 'subir' ? 1 : -1);
                    await pedir(actual, `/ordenes-productos/${id}`, { cantidad }, 'PUT');
                }
                if (ctx.sesion() !== actual) return;
                m.htmlAnterior = null;
            } catch (error) {
                if (ctx.sesion() !== actual) return;
                if (error.estado === 404) ctx.avisar('Esa línea ya no existe. Se actualiza la orden.', 5000);
                else if (error.estado === 409 && error.codigo !== 'DIA_CERRADO') ctx.avisar(error.message, 8000);
                else ctx.manejarError(error, actual);
            }
        });
    }

    function abrirDescuento(actual) {
        const m = actual.mesero;
        m.descuentoPorConfirmar = null;
        formDescuento.reset();
        errorDescuento.textContent = '';
        botonDescuento.textContent = 'Aplicar';
        dialogo.showModal();
    }

    formDescuento.addEventListener('input', () => {
        const actual = ctx.sesion();
        if (!actual?.mesero) return;
        // Cambiar cualquier dato vuelve a pedir el aviso del servidor.
        actual.mesero.descuentoPorConfirmar = null;
        botonDescuento.textContent = 'Aplicar';
        errorDescuento.textContent = '';
    });

    formDescuento.addEventListener('submit', async (evento) => {
        evento.preventDefault();
        const actual = ctx.sesion();
        const m = actual?.mesero;
        if (!m?.orden || botonDescuento.disabled) return;
        const { cuerpo, error } = datosDeDescuento({
            tipo: formDescuento.elements.tipo.value,
            valor: formDescuento.elements.valor.value,
            motivo: formDescuento.elements.motivo.value
        });
        if (error) {
            errorDescuento.textContent = error;
            return;
        }
        const clave = JSON.stringify(cuerpo);
        const datos = m.descuentoPorConfirmar === clave ? { ...cuerpo, confirmar: true } : cuerpo;
        botonDescuento.disabled = true;
        ctx.pausar();
        try {
            await pedir(actual, `/ordenes/${Number(m.orden.id)}/descuento`, datos);
            if (ctx.sesion() !== actual) return;
            dialogo.close();
            ctx.avisar('Descuento aplicado.', 5000);
        } catch (fallo) {
            if (ctx.sesion() !== actual) return;
            if (fallo.codigo === 'DESCUENTO_SUPERA_TOTAL') {
                m.descuentoPorConfirmar = clave;
                botonDescuento.textContent = 'Aplicar igual';
                errorDescuento.textContent = fallo.message;
            } else if (fallo.estado === 401 || fallo.codigo === 'DIA_CERRADO') {
                dialogo.close();
                ctx.manejarError(fallo, actual);
            } else errorDescuento.textContent = fallo.message;
        } finally {
            botonDescuento.disabled = false;
            if (ctx.sesion() === actual) ctx.reanudar(0);
        }
    });

    dialogo.querySelector('[data-cancelar]').addEventListener('click', () => dialogo.close());

    // ---- Eventos ------------------------------------------------------------------------

    raiz.addEventListener('click', (evento) => {
        const boton = evento.target.closest('button[data-accion]');
        const actual = ctx.sesion();
        const m = actual?.mesero;
        if (!boton || boton.disabled || !m || evento.detail > 1) return;
        const { accion } = boton.dataset;
        const id = Number(boton.dataset.id);
        const indice = Number(boton.dataset.indice);

        if (accion === 'mesa') irA(actual, 'orden', { mesaId: id, orden: null, lineas: [], cuenta: null });
        else if (accion === 'volver') irA(actual, 'mesas');
        else if (accion === 'abrir') abrirMesa(actual);
        else if (accion === 'reserva-si') abrirMesa(actual, m.reservaPorConfirmar?.id);
        else if (accion === 'pedido') irAPedido(actual);
        else if (accion === 'orden') irA(actual, 'orden');
        else if (accion === 'bajar' || accion === 'subir') editarLinea(actual, id, accion);
        else if (accion === 'quitar') {
            m.quitando = id;
            ctx.redibujar();
        } else if (accion === 'quitar-no') {
            m.quitando = null;
            ctx.redibujar();
        } else if (accion === 'quitar-si') editarLinea(actual, id, 'quitar');
        else if (accion === 'entregar') entregar(actual, id, boton.dataset.deshacer === 'true');
        else if (accion === 'descuento') abrirDescuento(actual);
        else if (accion === 'zona') {
            m.zonaCatalogo = boton.dataset.id;
            dibujarProductos(m);
        } else if (accion === 'producto') {
            const producto = m.productos?.find((item) => item.id === id);
            if (!producto) return;
            m.carrito = agregarProducto(m.carrito, producto);
            guardar(actual);
            dibujarCarrito(actual);
        } else if (accion === 'mas' || accion === 'menos') {
            m.carrito = cambiarCantidad(m.carrito, indice, accion === 'mas' ? 1 : -1);
            m.mensajeEnvio = '';
            guardar(actual);
            dibujarCarrito(actual);
        } else if (accion === 'enviar') enviar(actual);
        else if (accion === 'descartar') {
            m.carrito = carritoVacio();
            m.mensajeEnvio = '';
            guardar(actual);
            ctx.avisar('Revisa la orden: si el pedido llegó, aparece en la lista.', 8000);
            irA(actual, 'orden');
        }
    });

    raiz.addEventListener('input', (evento) => {
        const campo = evento.target;
        const actual = ctx.sesion();
        const m = actual?.mesero;
        if (!m) return;
        if (campo.id === 'meseroBuscar') {
            m.busqueda = campo.value;
            dibujarProductos(m);
        } else if (campo.dataset.campo === 'comentario') {
            m.carrito = ponerComentario(m.carrito, Number(campo.dataset.indice), campo.value);
            guardar(actual);
        }
    });

    return { iniciar, consultar, dibujar, ocultar, cerrarSesion };
}
