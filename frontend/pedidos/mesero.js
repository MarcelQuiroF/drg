import { escaparHTML, horaLocal, productoDisponible } from '../js/utils.js';
import { MESA_RESERVADA, textoReserva } from '../js/reservaMesa.js';
import { TEXTOS as TEXTOS_AVISOS } from './avisos.js';
import {
    agregarProducto,
    alternarNota,
    borrarCarritos,
    cambiarCantidad,
    cantidadDe,
    carritoVacio,
    cuerpoDelEnvio,
    envioIncierto,
    guardarCarrito,
    largoNotaLibre,
    leerCarrito,
    NOTAS_RAPIDAS,
    ponerNotaLibre,
    prepararEnvio,
    quitarProducto,
    separarNotas,
    unidades
} from './carrito.js';
import {
    agruparMesas,
    avisosListos,
    bs,
    categoriasDeZona,
    datosDeDescuento,
    edicionDeLinea,
    entregarLineas,
    estadoDeLinea,
    filtrarProductos,
    importeDelCarrito,
    lineasDeOrden,
    listosPorComanda,
    nombreMesa,
    porEntregar,
    textoAvisoListos,
    textoEdicion,
    textoEntrega,
    textoEspera,
    TEXTO_MESA,
    ZONAS_PRODUCTO
} from './meseroLogica.js';
import { ESTADOS, ZONAS } from './logica.js';

const VIGENCIA_DESHACER = 5000;
const DURACION_FALLO = 12_000;
const ROLES = { MESERO: 'Mesero', CAJERO: 'Cajero', ADMIN: 'Administrador' };
// Las pantallas que llevan la barra de abajo, y qué pestaña queda marcada en cada una
const PESTANA_DE = { entregar: 'entregar', mesas: 'mesas', orden: 'mesas', reserva: 'mesas', cuenta: 'cuenta' };
// Tocar rápido estos botones es sumar varias veces, no un doble toque por error
const REPETIBLES = new Set(['sumar', 'restar', 'mas', 'menos', 'hoja-mas', 'hoja-menos']);

// Pantalla del mesero (RF-65): lo que está por entregar, las mesas, la orden de una mesa y el pedido nuevo. Sin botones
// de cobro: el servidor tampoco lo permite con la sesión de la PWA (#200).
// ctx: raiz, pestanas, dialogo, hoja, almacen, sesion(), pausar(), reanudar(retardo), redibujar(), avisar(texto, ms),
// avisarListos(texto), manejarError(error, actual), pedirApi(ruta, opciones), avisosCelular(), cambiarAvisos(),
// hayVersion(), actualizarVersion(), elegirZona(zona), salir()
export function crearMesero(ctx) {
    const { raiz, pestanas, dialogo, hoja, almacen } = ctx;
    const formDescuento = dialogo.querySelector('form');
    const errorDescuento = dialogo.querySelector('[data-error]');
    const botonDescuento = formDescuento.querySelector('[data-aplicar]');

    function nuevoEstado() {
        return {
            pantalla: 'entregar',
            mesaId: null,
            orden: null,
            lineas: [],
            cuenta: null,
            pisos: null,
            pisoId: null,
            mesas: null,
            comandas: null,
            productos: null,
            // El catálogo se vuelve a pedir cada vez que se arma un pedido: los precios pueden cambiar en el día
            catalogoAlDia: false,
            carrito: carritoVacio(),
            zonaCatalogo: 'COCINA',
            categoriaId: null,
            busqueda: '',
            ocupado: false,
            // Qué botón muestra que está trabajando: la orden que se entrega o la mesa que se abre
            trabajando: null,
            // Lo último que se entregó, mientras se puede deshacer: { titulo, lineas, enOrden, enParte }
            deshacer: null,
            // La línea que se está cambiando: { id, base, cantidad, confirmando, error }
            linea: null,
            descuentoPorConfirmar: null,
            // La reserva por la que se pregunta antes de abrir la mesa (#49)
            reservaPorConfirmar: null,
            cargada: null,
            htmlAnterior: null,
            htmlEnvio: null,
            htmlHoja: null,
            esqueleto: false
        };
    }

    const pedir = (actual, ruta, datos, metodo) => ctx.pedirApi(ruta, { token: actual.token, datos, metodo });

    function iniciar(actual) {
        actual.mesero = nuevoEstado();
    }

    // Deja la pantalla sin nada del mesero: al salir, al cerrarse el día o al pasar a cocina
    function limpiar() {
        raiz.replaceChildren();
        pestanas.hidden = true;
        for (const ventana of [dialogo, hoja]) if (ventana.open) ventana.close();
    }

    function ocultar(actual) {
        if (!actual?.mesero) return;
        actual.mesero.cargada = null;
        actual.mesero.htmlAnterior = null;
        actual.mesero.esqueleto = false;
        limpiar();
    }

    function cerrarSesion() {
        borrarCarritos(almacen);
        limpiar();
    }

    // Si ya hay algo que mostrar se muestra enseguida, y la consulta de siempre lo pone al día
    function tieneDatos(m) {
        if (m.pantalla === 'entregar') return Boolean(m.comandas && m.mesas);
        if (m.pantalla === 'mesas') return Boolean(m.mesas);
        if (m.pantalla === 'pedido') return Boolean(m.productos);
        if (m.pantalla === 'orden') return Boolean(m.cuenta);
        return true;
    }

    function irA(actual, pantalla, cambios = {}) {
        const m = actual.mesero;
        ctx.pausar();
        Object.assign(m, { reservaPorConfirmar: null }, cambios, {
            pantalla,
            linea: null,
            htmlAnterior: null,
            htmlEnvio: null,
            esqueleto: false
        });
        m.cargada = tieneDatos(m) ? pantalla : null;
        actual.cargada = m.cargada !== null;
        raiz.replaceChildren();
        globalThis.scrollTo?.(0, 0);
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

        // En "Por entregar" las mesas solo dicen el piso: con pedirlas una vez alcanza
        if (pantalla === 'mesas' || (pantalla === 'entregar' && !m.mesas)) {
            const [pisos, mesas] = await Promise.all([
                m.pisos ?? pedirConsulta('/pisos?activo=true'),
                pedirConsulta('/mesas?activo=true')
            ]);
            if (!vigente() || m.pantalla !== pantalla) return abierto;
            Object.assign(m, { pisos, mesas });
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
        } else if (pantalla === 'pedido' && !m.catalogoAlDia) {
            const productos = await pedirConsulta('/productos');
            if (!vigente() || m.pantalla !== pantalla) return abierto;
            m.productos = productos.filter(productoDisponible);
            m.catalogoAlDia = true;
            // Se vuelve a dibujar con lo nuevo sin tocar el buscador, donde se puede estar escribiendo
            if (m.esqueleto) dibujarCatalogo(actual);
        }
        m.cargada = pantalla;
        return abierto;
    }

    // ---- Dibujo -------------------------------------------------------------------------

    function conservarFoco(contenedor, dibujar) {
        const activo = contenedor.contains(document.activeElement) ? document.activeElement : null;
        const { accion, id, indice, nota } = activo?.dataset ?? {};
        dibujar();
        if (!accion) return;
        [...contenedor.querySelectorAll('[data-accion]')]
            .find(
                ({ dataset }) =>
                    dataset.accion === accion && dataset.id === id && dataset.indice === indice && dataset.nota === nota
            )
            ?.focus();
    }

    const atributo = (si, nombre) => (si ? nombre : '');
    const claveOrden = (id) => `orden-${id}`;
    const claveMesa = (id) => `mesa-${id}`;

    function cabeceraHTML(titulo, detalle, accionHTML = '') {
        return `<header class="meseroCabecera">
            <div>
                <h2>${escaparHTML(titulo)}</h2>
                <p>${escaparHTML(detalle)}</p>
            </div>
            ${accionHTML}
        </header>`;
    }

    const volverHTML = (accion, texto) =>
        `<button type="button" class="meseroVolver" data-accion="${escaparHTML(accion)}">← ${escaparHTML(texto)}</button>`;

    function dibujarPestanas(actual) {
        const m = actual.mesero;
        const marcada = PESTANA_DE[m.pantalla];
        pestanas.hidden = !marcada;
        if (!marcada) return;
        const cuantas = porEntregar(m.comandas ?? []).length;
        const textos = {
            entregar: cuantas ? `Por entregar · ${cuantas}` : 'Por entregar',
            mesas: 'Mesas',
            cuenta: 'Cuenta'
        };
        const hayNovedad = ctx.hayVersion() || ctx.avisosCelular() === 'ofrecer';
        for (const boton of pestanas.querySelectorAll('button')) {
            const { id } = boton.dataset;
            const texto = boton.querySelector('span');
            if (texto.textContent !== textos[id]) texto.textContent = textos[id];
            if (id === marcada) boton.setAttribute('aria-current', 'page');
            else boton.removeAttribute('aria-current');
            if (id === 'cuenta') boton.querySelector('i').hidden = !hayNovedad;
        }
    }

    function deshacerHTML(actual, enOrden) {
        const { deshacer, ocupado } = actual.mesero;
        if (!deshacer || deshacer.enOrden !== enOrden) return '';
        return `<div class="meseroDeshacer">
            <p role="status">${escaparHTML(deshacer.titulo)}: ${escaparHTML(deshacer.enParte ? 'entregado en parte' : 'entregado')}</p>
            <button type="button" data-accion="deshacer" ${atributo(ocupado || actual.bloqueada, 'disabled')}>Deshacer</button>
        </div>`;
    }

    function entregarHTML(actual) {
        const m = actual.mesero;
        const tarjetas = porEntregar(m.comandas, m.mesas ?? [], m.pisos ?? []);
        const tarjetasHTML = tarjetas
            .map(({ ordenId, mesa, piso, desde, pagada, lineas }) => {
                const lineasHTML = lineas
                    .map(({ listo, producto, comentario }) => {
                        const comentarioHTML = comentario ? `<small>${escaparHTML(comentario)}</small>` : '';
                        return `<li>${escaparHTML(listo)} × ${escaparHTML(producto.nombre)}${comentarioHTML}</li>`;
                    })
                    .join('');
                const detalle = [piso, pagada && 'Pagada'].filter(Boolean).join(' · ');
                const detalleHTML = detalle ? `<p class="meseroDetalle">${escaparHTML(detalle)}</p>` : '';
                const trabajando = m.trabajando === claveOrden(ordenId);
                const estadoHTML = trabajando
                    ? 'aria-busy="true"'
                    : atributo(actual.bloqueada || m.ocupado, 'disabled');
                return `<article class="meseroEntrega">
                    <header>
                        <h3>${escaparHTML(nombreMesa(mesa))}</h3>
                        <p>${escaparHTML(textoEspera(desde))}</p>
                    </header>
                    ${detalleHTML}
                    <ul>${lineasHTML}</ul>
                    <button type="button" class="btn-primary" data-accion="entregar-mesa" data-id="${Number(ordenId)}"
                        aria-label="Entregar ${escaparHTML(nombreMesa(mesa))}" ${estadoHTML}>Entregar mesa</button>
                </article>`;
            })
            .join('');
        const vacioHTML =
            '<p class="meseroVacio">No hay nada por entregar. Lo que cocina marque como listo aparece aquí.</p>';
        return `${cabeceraHTML('Por entregar', 'Lo que ya está listo en cocina o cafetería')}
            ${tarjetasHTML || vacioHTML}${deshacerHTML(actual, false)}`;
    }

    function detalleDeMesa({ estado, listo, reserva }) {
        if (listo) return `${listo} ${listo === 1 ? 'lista' : 'listas'}`;
        if (estado === 'reservada' && reserva) return `${horaLocal(reserva.hora)} · ${reserva.cliente || 'Sin nombre'}`;
        return '';
    }

    function mesasHTML(actual) {
        const m = actual.mesero;
        const grupos = agruparMesas(m.pisos, m.mesas, m.comandas ?? []);
        if (!grupos.length) return `${cabeceraHTML('Mesas', '')}<p class="meseroVacio">No hay mesas activas.</p>`;
        const elegido = grupos.find(({ piso }) => Number(piso.id) === m.pisoId) ?? grupos[0];
        const botonesHTML = grupos
            .map(
                ({ piso }) => `<button type="button" data-accion="piso" data-id="${Number(piso.id)}"
                    aria-pressed="${escaparHTML(piso === elegido.piso)}">${escaparHTML(piso.nombre)}</button>`
            )
            .join('');
        const pisosHTML =
            grupos.length > 1 ? `<div class="meseroOpciones" role="group" aria-label="Piso">${botonesHTML}</div>` : '';
        const tarjetasHTML = elegido.mesas
            .map((item) => {
                const { mesa, estado } = item;
                const detalle = detalleDeMesa(item);
                const detalleHTML = detalle ? `<span>${escaparHTML(detalle)}</span>` : '';
                const trabajando = m.trabajando === claveMesa(mesa.id);
                const etiqueta = [nombreMesa(mesa), TEXTO_MESA[estado], detalle].filter(Boolean).join(', ');
                // Solo abrir una mesa escribe en el sistema: ver una ocupada se puede siempre
                const frenada = estado !== 'ocupada' && (actual.bloqueada || m.ocupado);
                const estadoHTML = trabajando ? 'aria-busy="true"' : atributo(frenada, 'disabled');
                return `<button type="button" class="meseroMesa" data-accion="mesa" data-id="${Number(mesa.id)}"
                    data-estado="${escaparHTML(estado)}" aria-label="${escaparHTML(etiqueta)}" ${estadoHTML}>
                    <strong>${escaparHTML(mesa.numero ?? mesa.nombre)}</strong>
                    <em>${escaparHTML(TEXTO_MESA[estado])}</em>
                    ${detalleHTML}
                </button>`;
            })
            .join('');
        return `${cabeceraHTML('Mesas', grupos.length > 1 ? '' : elegido.piso.nombre)}${pisosHTML}
            <div class="meseroMesas">${tarjetasHTML}</div>
            <p class="meseroDetalle">Libre: un toque abre la mesa y va directo a tomar el pedido.</p>`;
    }

    function mesaActual(m) {
        return m.mesas?.find(({ id }) => id === m.mesaId) ?? m.orden?.Mesa;
    }

    const nombreMesaActual = (m) => nombreMesa(mesaActual(m));

    function reservaHTML(actual) {
        const m = actual.mesero;
        const estadoHTML = m.trabajando ? 'aria-busy="true"' : atributo(actual.bloqueada || m.ocupado, 'disabled');
        return `${cabeceraHTML(nombreMesaActual(m), '', volverHTML('mesas', 'Mesas'))}
            <section class="meseroReserva" aria-labelledby="meseroTituloReserva">
                <h3 id="meseroTituloReserva">Mesa reservada</h3>
                <p role="alert">${escaparHTML(textoReserva(m.reservaPorConfirmar))}</p>
                <p>Si es otra persona, cancela y elige otra mesa.</p>
                <button type="button" class="btn-primary" data-accion="reserva-si" ${estadoHTML}>Es el cliente de la reserva</button>
                <button type="button" class="btn-secondary" data-accion="mesas">Cancelar</button>
            </section>`;
    }

    function lineaOrdenHTML(linea) {
        const { clave, texto } = estadoDeLinea(linea);
        const comentarioHTML = linea.comentario ? `<small>${escaparHTML(linea.comentario)}</small>` : '';
        return `<li><button type="button" class="meseroLinea" data-accion="linea" data-id="${Number(linea.id)}"
                aria-haspopup="dialog">
            <strong>${escaparHTML(linea.cantidad)} × ${escaparHTML(linea.nombre)}</strong>
            ${comentarioHTML}
            <span class="meseroEstado" data-estado="${escaparHTML(clave)}">${escaparHTML(texto)}</span>
        </button></li>`;
    }

    // Sin productos, juegos, entrada ni cobros: se abrió por error o se fueron sin pedir
    const ordenVacia = (cuenta) =>
        Boolean(cuenta) && cuenta.estado === 'ABIERTA' && !cuenta.productos.length && !cuenta.juegos.length;

    function ordenHTML(actual) {
        const m = actual.mesero;
        const titulo = nombreMesaActual(m);
        const frenadoHTML = atributo(actual.bloqueada || m.ocupado, 'disabled');
        const volver = volverHTML('mesas', 'Mesas');
        if (!m.orden) {
            return `${cabeceraHTML(titulo, 'Sin orden abierta', volver)}
                <p class="meseroVacio">La mesa está libre.</p>
                <button type="button" class="btn-primary" data-accion="abrir" ${frenadoHTML}>Abrir mesa y tomar pedido</button>
                ${deshacerHTML(actual, true)}`;
        }
        const itemsHTML = m.lineas.map(lineaOrdenHTML).join('');
        const lineasHTML = itemsHTML
            ? `<ul class="meseroLineas">${itemsHTML}</ul>`
            : '<p class="meseroVacio">Todavía no hay pedidos en esta mesa.</p>';
        const { cuenta } = m;
        const descuentoHTML = cuenta?.descuentos
            ? `<div><dt>Subtotal</dt><dd>${escaparHTML(bs(cuenta.subtotal))}</dd></div>
                <div><dt>Descuentos</dt><dd>−${escaparHTML(bs(cuenta.descuentos))}</dd></div>`
            : '';
        const cuentaHTML = cuenta
            ? `<dl class="meseroTotal">${descuentoHTML}
                <div><dt>Total</dt><dd>${escaparHTML(bs(cuenta.total))}</dd></div></dl>`
            : '';
        const parcialHTML =
            cuenta?.estado === 'PARCIAL'
                ? '<p role="note" class="meseroNota" data-tipo="aviso">Esta mesa ya tiene un cobro parcial en la caja.</p>'
                : '';
        const sinEnviar = unidades(leerCarrito(almacen, m.mesaId));
        const sinEnviarHTML = sinEnviar
            ? `<p role="note" class="meseroNota">Tienes ${escaparHTML(sinEnviar === 1 ? '1 unidad' : `${sinEnviar} unidades`)} sin enviar en esta mesa.</p>`
            : '';
        const liberarHTML = ordenVacia(cuenta)
            ? `<button type="button" class="meseroPeligro" data-accion="liberar" ${frenadoHTML}>Liberar mesa</button>`
            : '';
        return `${cabeceraHTML(titulo, `Abierta a las ${horaLocal(m.orden.createdAt)}`, volver)}
            ${lineasHTML}${parcialHTML}${sinEnviarHTML}${liberarHTML}
            <div class="meseroPie">
                ${deshacerHTML(actual, true)}
                ${cuentaHTML}
                <div class="meseroPieBotones">
                    <button type="button" class="btn-secondary" data-accion="descuento" ${frenadoHTML}>Descuento</button>
                    <button type="button" class="btn-primary" data-accion="pedido">+ Agregar pedido</button>
                </div>
            </div>`;
    }

    function dibujarHoja(actual) {
        const m = actual.mesero;
        const { linea: abierta } = m;
        if (!abierta) {
            if (hoja.open) hoja.close();
            return;
        }
        const linea = m.lineas.find(({ id }) => id === abierta.id);
        if (!linea) {
            m.linea = null;
            hoja.close();
            ctx.avisar('Esa línea ya no está en la orden.', 5000);
            return;
        }
        // La cambió otra persona mientras se miraba: guardar lo que se veía pisaría su cambio
        if (linea.cantidad !== abierta.base) {
            Object.assign(abierta, {
                base: linea.cantidad,
                cantidad: linea.cantidad,
                error: `La cantidad cambió mientras tanto: ahora es ${linea.cantidad}.`
            });
        }
        const { minimo, maximo, puedeQuitar } = edicionDeLinea(linea);
        abierta.cantidad = Math.min(maximo, Math.max(minimo, abierta.cantidad));
        if (!puedeQuitar) abierta.confirmando = false;
        const frenado = actual.bloqueada || m.ocupado;
        const frenadoHTML = atributo(frenado, 'disabled');
        const contadoresHTML = Object.entries(ESTADOS)
            .filter(([clave]) => linea[clave] > 0)
            .map(([clave, texto]) => `<div><dt>${escaparHTML(texto)}</dt><dd>${escaparHTML(linea[clave])}</dd></div>`)
            .join('');
        const comentarioHTML = linea.comentario ? `<p>${escaparHTML(linea.comentario)}</p>` : '';
        const entregarLineaHTML = linea.listo
            ? `<button type="button" class="btn-primary" data-accion="entregar-linea" ${frenadoHTML}>Entregar · ${escaparHTML(linea.listo)}</button>`
            : '';
        let quitarHTML = '';
        if (puedeQuitar) {
            quitarHTML = abierta.confirmando
                ? `<button type="button" class="btn-primary" data-accion="quitar-si" ${frenadoHTML}>Confirmar: quitar ${escaparHTML(linea.nombre)}</button>
                    <button type="button" class="btn-secondary" data-accion="quitar-no">No quitar</button>`
                : `<button type="button" class="meseroPeligro" data-accion="quitar" ${frenadoHTML}>Quitar de la orden</button>`;
        }
        const sinCambiosHTML = atributo(frenado || abierta.cantidad === linea.cantidad, 'disabled');
        const topeMenosHTML = atributo(frenado || abierta.cantidad <= minimo, 'disabled');
        const topeMasHTML = atributo(frenado || abierta.cantidad >= maximo, 'disabled');
        const guardarHTML = abierta.confirmando
            ? ''
            : `<button type="button" class="btn-primary" data-accion="guardar-linea" ${sinCambiosHTML}>Guardar</button>`;
        const contenidoHTML = `<header>
                <h2 id="tituloLinea">${escaparHTML(linea.nombre)}</h2>
                <button type="button" class="meseroVolver" data-accion="cerrar-hoja">Cerrar</button>
            </header>
            ${comentarioHTML}
            <dl class="pedidosContadores">${contadoresHTML}</dl>
            ${entregarLineaHTML}
            <div class="meseroCantidad">
                <button type="button" data-accion="hoja-menos" aria-label="Uno menos" ${topeMenosHTML}>−</button>
                <output aria-label="Cantidad">${escaparHTML(abierta.cantidad)}</output>
                <button type="button" data-accion="hoja-mas" aria-label="Uno más" ${topeMasHTML}>+</button>
            </div>
            <p class="meseroDetalle">${escaparHTML(textoEdicion(linea))}</p>
            <p class="meseroError" role="alert">${escaparHTML(abierta.error)}</p>
            ${guardarHTML}${quitarHTML}`;
        if (contenidoHTML !== m.htmlHoja) {
            conservarFoco(hoja, () => {
                hoja.innerHTML = contenidoHTML;
            });
            m.htmlHoja = contenidoHTML;
        }
        if (!hoja.open) hoja.showModal();
    }

    function cuentaHTML(actual) {
        const { nombre, rol } = actual.empleado ?? {};
        const avisos = ctx.avisosCelular();
        const conInterruptor = ['ofrecer', 'apagado', 'activo'].includes(avisos);
        const interruptorHTML = conInterruptor
            ? `<button type="button" role="switch" class="meseroInterruptor" data-accion="avisos"
                aria-checked="${escaparHTML(avisos === 'activo')}" aria-labelledby="meseroTituloAvisos"></button>`
            : '';
        const avisosHTML = avisos
            ? `<section class="meseroAvisos">
                <div>
                    <h3 id="meseroTituloAvisos">Avisos de «Listo» en este celular</h3>
                    <p class="meseroDetalle">${escaparHTML(TEXTOS_AVISOS[avisos])}</p>
                </div>
                ${interruptorHTML}
            </section>`
            : '';
        const nombresDeZona = { MESAS: 'Mesas', ...ZONAS };
        const botonesHTML = actual.zonas
            .map(
                (zona) => `<button type="button" data-accion="pantalla" data-id="${escaparHTML(zona)}"
                    aria-pressed="${escaparHTML(zona === actual.zona)}">${escaparHTML(nombresDeZona[zona])}</button>`
            )
            .join('');
        const zonasHTML =
            actual.zonas.length > 1
                ? `<h3 class="meseroDetalle">Pantalla</h3>
                    <div class="meseroOpciones" role="group" aria-label="Pantalla">${botonesHTML}</div>`
                : '';
        const versionHTML = ctx.hayVersion()
            ? '<button type="button" class="meseroVersion" data-accion="version">Hay una versión nueva: tocar para actualizar</button>'
            : '';
        return `${cabeceraHTML('Cuenta', [nombre, ROLES[rol] ?? rol].filter(Boolean).join(' · '))}
            ${avisosHTML}${zonasHTML}${versionHTML}
            <button type="button" class="meseroPeligro meseroSalir" data-accion="salir">Cerrar sesión</button>`;
    }

    // El pedido se dibuja por partes: el buscador y las notas no se tocan mientras se escribe en ellos.
    function esqueletoPedido(actual) {
        const m = actual.mesero;
        const zonasHTML = Object.entries(ZONAS_PRODUCTO)
            .map(
                ([zona, texto]) =>
                    `<button type="button" data-accion="zona" data-id="${escaparHTML(zona)}">${escaparHTML(texto)}</button>`
            )
            .join('');
        const encabezadoHTML = cabeceraHTML('Pedido', nombreMesaActual(m), volverHTML('orden', 'Orden'));
        raiz.innerHTML = `${encabezadoHTML}
            <input id="meseroBuscar" type="search" autocomplete="off" placeholder="Buscar producto"
                aria-label="Buscar producto en todo el menú" value="${escaparHTML(m.busqueda)}">
            <div id="meseroFiltros">
                <div class="meseroOpciones" id="meseroZonas" role="group" aria-label="Zona">${zonasHTML}</div>
                <div class="meseroCategorias" id="meseroCategorias" role="group" aria-label="Categoría"></div>
            </div>
            <div id="meseroProductos"></div>
            <div class="meseroPie" id="meseroBarra"></div>`;
        m.esqueleto = true;
    }

    function dibujarCatalogo(actual) {
        const m = actual.mesero;
        const productos = m.productos ?? [];
        const buscando = Boolean(m.busqueda.trim());
        raiz.querySelector('#meseroFiltros').hidden = buscando;
        for (const boton of raiz.querySelectorAll('#meseroZonas button')) {
            boton.setAttribute('aria-pressed', String(boton.dataset.id === m.zonaCatalogo));
        }
        const categorias = categoriasDeZona(productos, m.zonaCatalogo);
        // La categoría elegida pudo quedarse sin productos al actualizar el catálogo
        if (!categorias.some(({ id }) => id === m.categoriaId)) m.categoriaId = null;
        const categoriasHTML = [{ id: null, nombre: 'Todo' }, ...categorias]
            .map(
                ({ id, nombre }) => `<button type="button" data-accion="categoria" data-id="${Number(id)}"
                    aria-pressed="${escaparHTML(id === m.categoriaId)}">${escaparHTML(nombre)}</button>`
            )
            .join('');
        const chips = raiz.querySelector('#meseroCategorias');
        conservarFoco(chips, () => {
            chips.innerHTML = categoriasHTML;
        });
        chips.hidden = categorias.length < 2;
        dibujarProductos(actual);
    }

    function dibujarProductos(actual) {
        const m = actual.mesero;
        const contenedor = raiz.querySelector('#meseroProductos');
        const lista = filtrarProductos(m.productos ?? [], {
            zona: m.zonaCatalogo,
            categoriaId: m.categoriaId,
            busqueda: m.busqueda
        });
        const productosHTML = lista
            .map(({ id, nombre, precio }) => {
                const cantidad = cantidadDe(m.carrito, id);
                const nombreHTML = escaparHTML(nombre);
                const restarHTML = cantidad
                    ? `<button type="button" class="btn-secondary" data-accion="restar" data-id="${Number(id)}"
                            aria-label="Quitar uno de ${nombreHTML}">−</button>
                        <output>${escaparHTML(cantidad)}</output>`
                    : '';
                const elegidoHTML = atributo(cantidad, 'data-elegido');
                return `<li ${elegidoHTML}>
                    <div><strong>${nombreHTML}</strong><span>${escaparHTML(bs(precio))}</span></div>
                    ${restarHTML}
                    <button type="button" class="btn-primary" data-accion="sumar" data-id="${Number(id)}"
                        aria-label="Agregar uno de ${nombreHTML}">+</button>
                </li>`;
            })
            .join('');
        const contenidoHTML = productosHTML
            ? `<ul class="meseroProductos">${productosHTML}</ul>`
            : '<p class="meseroVacio">No hay productos para mostrar.</p>';
        conservarFoco(contenedor, () => {
            contenedor.innerHTML = contenidoHTML;
        });
        dibujarBarra(actual);
    }

    function dibujarBarra(actual) {
        const m = actual.mesero;
        const total = unidades(m.carrito);
        const importe = importeDelCarrito(m.carrito, m.productos ?? []);
        let texto = 'Toca + para agregar productos';
        if (total) {
            texto = `Revisar ${total} ${total === 1 ? 'producto' : 'productos'}`;
            if (importe !== null) texto += ` · ${bs(importe)}`;
        }
        const vacioHTML = atributo(!total, 'disabled');
        const barraHTML = `<button type="button" class="btn-primary" data-accion="revisar" ${vacioHTML}>
            ${escaparHTML(texto)}</button>`;
        raiz.querySelector('#meseroBarra').innerHTML = barraHTML;
    }

    function esqueletoRevisar(actual) {
        const m = actual.mesero;
        const encabezadoHTML = cabeceraHTML('Revisar pedido', nombreMesaActual(m), volverHTML('orden', 'Orden'));
        raiz.innerHTML = `${encabezadoHTML}
            <div id="meseroLineas"></div>
            <div class="meseroPie">
                <p id="meseroEnvioEstado" role="status"></p>
                <div id="meseroEnvio"></div>
            </div>`;
        m.esqueleto = true;
        m.htmlEnvio = null;
    }

    function dibujarCarrito(actual) {
        const m = actual.mesero;
        const contenedor = raiz.querySelector('#meseroLineas');
        if (!contenedor) return;
        const frenadoHTML = atributo(m.carrito.envio, 'disabled');
        const lineasHTML = m.carrito.lineas
            .map((linea, indice) => {
                const { rapidas, libre } = separarNotas(linea.comentario);
                const nombreHTML = escaparHTML(linea.nombre);
                const notasHTML = NOTAS_RAPIDAS.map(
                    (nota) => `<button type="button" data-accion="nota" data-indice="${Number(indice)}"
                        data-nota="${escaparHTML(nota)}" aria-pressed="${escaparHTML(rapidas.includes(nota))}"
                        ${frenadoHTML}>${escaparHTML(nota)}</button>`
                ).join('');
                return `<article class="meseroRevision">
                    <header>
                        <h3>${nombreHTML}</h3>
                        <div class="meseroCantidad">
                            <button type="button" data-accion="menos" data-indice="${Number(indice)}"
                                aria-label="Quitar uno de ${nombreHTML}" ${frenadoHTML}>−</button>
                            <output>${escaparHTML(linea.cantidad)}</output>
                            <button type="button" data-accion="mas" data-indice="${Number(indice)}"
                                aria-label="Agregar uno de ${nombreHTML}" ${frenadoHTML}>+</button>
                        </div>
                    </header>
                    <div class="meseroCategorias" role="group" aria-label="Notas de ${nombreHTML}">${notasHTML}</div>
                    <input data-campo="nota" data-indice="${Number(indice)}" maxlength="${Number(largoNotaLibre(linea.comentario))}"
                        placeholder="Otra nota…" aria-label="Otra nota para ${nombreHTML}" autocomplete="off"
                        value="${escaparHTML(libre)}" ${frenadoHTML}>
                </article>`;
            })
            .join('');
        const contenidoHTML = lineasHTML || '<p class="meseroVacio">El pedido está vacío.</p>';
        conservarFoco(contenedor, () => {
            contenedor.innerHTML = contenidoHTML;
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
        const estadoHTML = m.enviando ? 'aria-busy="true"' : atributo(sinSenal || (!incierto && !total), 'disabled');
        const textoEnvio = incierto && !m.enviando ? 'Reintentar el envío' : `Enviar a cocina · ${total}`;
        const enviandoHTML = atributo(m.enviando, 'disabled');
        const otroHTML = incierto
            ? `<button type="button" class="btn-secondary" data-accion="descartar" ${enviandoHTML}>Descartar y revisar la orden</button>`
            : '<button type="button" class="btn-secondary" data-accion="seguir">← Seguir agregando</button>';
        const contenidoHTML = `${otroHTML}
            <button type="button" class="btn-primary" data-accion="enviar" ${estadoHTML}>${escaparHTML(textoEnvio)}</button>`;
        if (m.htmlEnvio !== contenidoHTML) {
            conservarFoco(acciones, () => {
                acciones.innerHTML = contenidoHTML;
            });
            m.htmlEnvio = contenidoHTML;
        }
    }

    const PANTALLAS = {
        entregar: entregarHTML,
        mesas: mesasHTML,
        reserva: reservaHTML,
        orden: ordenHTML,
        cuenta: cuentaHTML
    };

    function dibujar(actual) {
        const m = actual.mesero;
        dibujarPestanas(actual);
        dibujarHoja(actual);
        if (m.cargada !== m.pantalla) return;
        if (m.pantalla === 'pedido') {
            if (m.esqueleto) return;
            esqueletoPedido(actual);
            dibujarCatalogo(actual);
            return;
        }
        if (m.pantalla === 'revisar') {
            if (m.esqueleto) return dibujarEnvio(actual);
            esqueletoRevisar(actual);
            dibujarCarrito(actual);
            return;
        }
        const contenidoHTML = PANTALLAS[m.pantalla](actual);
        if (contenidoHTML === m.htmlAnterior) return;
        conservarFoco(raiz, () => {
            raiz.innerHTML = contenidoHTML;
        });
        m.htmlAnterior = contenidoHTML;
    }

    // ---- Acciones -----------------------------------------------------------------------

    function guardar(actual) {
        const m = actual.mesero;
        guardarCarrito(almacen, m.mesaId, m.carrito);
    }

    async function ejecutar(actual, tarea, trabajando = null) {
        const m = actual.mesero;
        ctx.pausar();
        Object.assign(m, { ocupado: true, trabajando });
        ctx.redibujar();
        try {
            await tarea();
        } finally {
            // Aunque se haya cambiado a cocina a mitad: al volver a Mesas los botones no pueden seguir frenados
            Object.assign(m, { ocupado: false, trabajando: null });
            if (ctx.sesion() === actual) {
                ctx.redibujar();
                ctx.reanudar(0);
            }
        }
    }

    // `reservaId`: la reserva que el mesero confirmó. Sin ella, si la mesa está reservada el servidor no abre nada y
    // la pantalla pregunta (RF-06, #49).
    async function abrirMesa(actual, mesaId, reservaId = null) {
        const m = actual.mesero;
        const { pantalla } = m;
        await ejecutar(
            actual,
            async () => {
                try {
                    const { orden } = await pedir(actual, '/ordenes', {
                        mesa_id: mesaId,
                        ...(reservaId ? { reserva_id: reservaId } : {})
                    });
                    if (ctx.sesion() !== actual) return;
                    // Lo que haya quedado sin enviar era de la orden anterior de esta mesa, no de estos clientes
                    guardarCarrito(almacen, mesaId, carritoVacio());
                    // Si mientras tanto se tocó otra pestaña, no se le cambia la pantalla: la mesa ya sale ocupada
                    if (m.pantalla !== pantalla) return;
                    Object.assign(m, { mesaId, orden, lineas: [], cuenta: null });
                    irAPedido(actual);
                } catch (error) {
                    if (ctx.sesion() !== actual) return;
                    const sigueAqui = m.pantalla === pantalla;
                    if (error.codigo === MESA_RESERVADA) {
                        if (sigueAqui) {
                            irA(actual, 'reserva', { mesaId, orden: null, reservaPorConfirmar: error.reserva });
                        }
                    } else if (error.codigo === 'RESERVA_CAMBIO') {
                        ctx.avisar(error.message, 8000);
                        if (sigueAqui) irA(actual, 'mesas');
                    } else if (error.estado === 409 && error.codigo !== 'DIA_CERRADO') {
                        ctx.avisar(`${error.message} Se muestra su orden.`, 6000);
                        if (sigueAqui) verOrden(actual, mesaId);
                    } else ctx.manejarError(error, actual);
                }
            },
            claveMesa(mesaId)
        );
    }

    function verOrden(actual, mesaId) {
        irA(actual, 'orden', { mesaId, orden: null, lineas: [], cuenta: null });
    }

    function irAPedido(actual) {
        const m = actual.mesero;
        const carrito = leerCarrito(almacen, m.mesaId);
        irA(actual, carrito.envio ? 'revisar' : 'pedido', {
            carrito,
            mensajeEnvio: '',
            busqueda: '',
            categoriaId: null,
            catalogoAlDia: false
        });
    }

    // #44: una orden vacía se borra y la mesa queda libre. Abrir una mesa es un solo toque, así que hace falta poder
    // corregir un toque por error desde el celular. Se vuelve a mirar la cuenta justo antes: si otra persona ya pidió
    // algo para esta mesa, borrar la orden le borraría el pedido.
    async function liberarMesa(actual) {
        const m = actual.mesero;
        const ruta = `/ordenes/${Number(m.orden.id)}`;
        await ejecutar(actual, async () => {
            try {
                const cuenta = await pedir(actual, `${ruta}/cuenta`);
                if (ctx.sesion() !== actual) return;
                if (!ordenVacia(cuenta)) {
                    ctx.avisar('La mesa ya tiene algo pedido: no se puede liberar.', 6000);
                    return;
                }
                await pedir(actual, ruta, undefined, 'DELETE');
                if (ctx.sesion() !== actual) return;
                ctx.avisar('Mesa liberada.', 5000);
                if (m.pantalla === 'orden') irA(actual, 'mesas');
            } catch (error) {
                if (ctx.sesion() !== actual) return;
                if (error.estado === 404) ctx.avisar('Esa orden ya no existe. Se actualiza la mesa.', 5000);
                else if (error.estado === 409 && error.codigo !== 'DIA_CERRADO') ctx.avisar(error.message, 8000);
                else ctx.manejarError(error, actual);
            }
        });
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
                if (m.pantalla === 'revisar') dibujarCarrito(actual);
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

    // Lo que respondió el servidor de cada línea pasa a la pantalla sin esperar la próxima consulta. También a
    // `listosPrevios`: si no, deshacer una entrega sonaría como un plato recién listo.
    function ponerContadores(m, contadores) {
        const alDia = (linea) => {
            const nuevos = contadores.get(linea.id);
            if (!nuevos) return linea;
            const { cantidad, pendiente, preparando, listo, entregado } = nuevos;
            return { ...linea, cantidad, pendiente, preparando, listo, entregado };
        };
        m.comandas = (m.comandas ?? []).map(alDia);
        m.lineas = m.lineas.map(alDia);
        for (const [id, { listo }] of contadores) m.listosPrevios?.set(id, listo);
    }

    // Entregar una mesa, una sola línea o deshacer: es la misma operación con distintas líneas (#405).
    async function entregar(actual, { titulo, lineas, enOrden = false, deshacer = false, trabajando = null }) {
        const m = actual.mesero;
        if (!lineas.length) return;
        m.deshacer = null;
        await ejecutar(
            actual,
            async () => {
                const resultado = await entregarLineas(
                    lineas,
                    ({ id, cantidad }) =>
                        pedir(actual, `/comandas/${Number(id)}/entregar`, {
                            cantidad,
                            ...(deshacer ? { deshacer: true } : {})
                        }),
                    { deshacer, seguir: () => ctx.sesion() === actual }
                );
                if (ctx.sesion() !== actual) return;
                ponerContadores(m, resultado.contadores);
                if (!deshacer && resultado.hechas.length) {
                    ofrecerDeshacer(actual, {
                        titulo,
                        lineas: resultado.hechas,
                        enOrden,
                        enParte: resultado.hechas.length < lineas.length
                    });
                }
                const texto = textoEntrega(titulo, resultado, deshacer);
                if (texto) ctx.avisar(texto, DURACION_FALLO);
                if (resultado.corte) ctx.manejarError(resultado.corte, actual);
            },
            trabajando
        );
    }

    function ofrecerDeshacer(actual, paso) {
        const m = actual.mesero;
        m.deshacer = paso;
        setTimeout(() => {
            if (ctx.sesion() !== actual || m.deshacer !== paso) return;
            m.deshacer = null;
            ctx.redibujar();
        }, VIGENCIA_DESHACER);
    }

    function entregarMesa(actual, ordenId) {
        const tarjeta = porEntregar(actual.mesero.comandas).find((item) => item.ordenId === ordenId);
        if (!tarjeta) return;
        entregar(actual, {
            titulo: nombreMesa(tarjeta.mesa),
            lineas: tarjeta.lineas.map(({ id, producto, listo, entregado }) => ({
                id,
                nombre: producto.nombre,
                cantidad: listo,
                entregado
            })),
            trabajando: claveOrden(ordenId)
        });
    }

    function lineaDeLaHoja(m) {
        return m.linea && m.lineas.find(({ id }) => id === m.linea.id);
    }

    function entregarLinea(actual) {
        const m = actual.mesero;
        const linea = lineaDeLaHoja(m);
        if (!linea?.listo) return;
        m.linea = null;
        const { id, nombre, listo, entregado } = linea;
        entregar(actual, { titulo: nombre, lineas: [{ id, nombre, cantidad: listo, entregado }], enOrden: true });
    }

    function deshacerEntrega(actual) {
        const { deshacer } = actual.mesero;
        if (!deshacer) return;
        entregar(actual, { ...deshacer, deshacer: true });
    }

    // #211: cambiar la cantidad y quitar llaman a PUT y DELETE /ordenes-productos/:id. El servidor decide (bloquea la
    // orden y revisa preparación, cobros y descuentos); aquí solo se muestra su respuesta, en la misma ventana.
    async function editarLinea(actual, { quitar = false } = {}) {
        const m = actual.mesero;
        const { linea: abierta } = m;
        if (!lineaDeLaHoja(m)) return;
        abierta.error = '';
        const ruta = `/ordenes-productos/${Number(abierta.id)}`;
        await ejecutar(actual, async () => {
            try {
                if (quitar) await pedir(actual, ruta, undefined, 'DELETE');
                else await pedir(actual, ruta, { cantidad: abierta.cantidad }, 'PUT');
                if (ctx.sesion() === actual && m.linea === abierta) m.linea = null;
            } catch (error) {
                if (ctx.sesion() !== actual) return;
                abierta.confirmando = false;
                if (error.estado === 404) {
                    m.linea = null;
                    ctx.avisar('Esa línea ya no existe. Se actualiza la orden.', 5000);
                } else if ([400, 409].includes(error.estado) && error.codigo !== 'DIA_CERRADO') {
                    abierta.error = error.message;
                } else {
                    m.linea = null;
                    ctx.manejarError(error, actual);
                }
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

    function cambiarCarrito(actual, carrito) {
        const m = actual.mesero;
        m.carrito = carrito;
        m.mensajeEnvio = '';
        guardar(actual);
        if (m.pantalla === 'pedido') dibujarProductos(actual);
        else dibujarCarrito(actual);
    }

    function cambiarHoja(actual, cambios) {
        const { linea } = actual.mesero;
        if (!linea) return;
        Object.assign(linea, { error: '' }, cambios);
        dibujarHoja(actual);
    }

    const ACCIONES = {
        // Barra de abajo
        entregar: (actual) => irA(actual, 'entregar'),
        mesas: (actual) => irA(actual, 'mesas'),
        cuenta: (actual) => irA(actual, 'cuenta'),
        // Por entregar
        'entregar-mesa': (actual, { id }) => entregarMesa(actual, id),
        deshacer: deshacerEntrega,
        // Mesas
        piso(actual, { id }) {
            actual.mesero.pisoId = id;
            ctx.redibujar();
        },
        mesa(actual, { id, boton }) {
            if (boton.dataset.estado === 'ocupada') verOrden(actual, id);
            else abrirMesa(actual, id);
        },
        abrir: (actual) => abrirMesa(actual, actual.mesero.mesaId),
        'reserva-si': (actual) => abrirMesa(actual, actual.mesero.mesaId, actual.mesero.reservaPorConfirmar?.id),
        // Orden de la mesa
        orden: (actual) => irA(actual, 'orden'),
        pedido: irAPedido,
        descuento: abrirDescuento,
        liberar: liberarMesa,
        linea(actual, { id }) {
            const m = actual.mesero;
            const linea = m.lineas.find((item) => item.id === id);
            if (!linea) return;
            m.linea = { id, base: linea.cantidad, cantidad: linea.cantidad, confirmando: false, error: '' };
            dibujarHoja(actual);
        },
        // Ventana de una línea
        'cerrar-hoja': () => hoja.close(),
        'hoja-menos': (actual) => cambiarHoja(actual, { cantidad: actual.mesero.linea.cantidad - 1 }),
        'hoja-mas': (actual) => cambiarHoja(actual, { cantidad: actual.mesero.linea.cantidad + 1 }),
        'entregar-linea': entregarLinea,
        'guardar-linea': (actual) => editarLinea(actual),
        quitar: (actual) => cambiarHoja(actual, { confirmando: true }),
        'quitar-no': (actual) => cambiarHoja(actual, { confirmando: false }),
        'quitar-si': (actual) => editarLinea(actual, { quitar: true }),
        // Pedido
        zona(actual, { boton }) {
            Object.assign(actual.mesero, { zonaCatalogo: boton.dataset.id, categoriaId: null });
            dibujarCatalogo(actual);
        },
        categoria(actual, { id }) {
            actual.mesero.categoriaId = id || null;
            dibujarCatalogo(actual);
        },
        sumar(actual, { id }) {
            const m = actual.mesero;
            const producto = m.productos?.find((item) => item.id === id);
            if (producto) cambiarCarrito(actual, agregarProducto(m.carrito, producto));
        },
        restar: (actual, { id }) => cambiarCarrito(actual, quitarProducto(actual.mesero.carrito, id)),
        revisar: (actual) => irA(actual, 'revisar'),
        seguir: (actual) => irA(actual, 'pedido'),
        mas: (actual, { indice }) => cambiarCarrito(actual, cambiarCantidad(actual.mesero.carrito, indice, 1)),
        menos: (actual, { indice }) => cambiarCarrito(actual, cambiarCantidad(actual.mesero.carrito, indice, -1)),
        nota: (actual, { indice, boton }) =>
            cambiarCarrito(actual, alternarNota(actual.mesero.carrito, indice, boton.dataset.nota)),
        enviar,
        descartar(actual) {
            const m = actual.mesero;
            m.carrito = carritoVacio();
            m.mensajeEnvio = '';
            guardar(actual);
            ctx.avisar('Revisa la orden: si el pedido llegó, aparece en la lista.', 8000);
            irA(actual, 'orden');
        },
        // Cuenta
        avisos: () => ctx.cambiarAvisos(),
        pantalla: (_actual, { boton }) => ctx.elegirZona(boton.dataset.id),
        version: () => ctx.actualizarVersion(),
        salir: () => ctx.salir()
    };

    function alPulsar(evento) {
        const boton = evento.target.closest('button[data-accion]');
        const actual = ctx.sesion();
        const m = actual?.mesero;
        if (!boton || boton.disabled || boton.getAttribute('aria-busy') === 'true' || !m) return;
        // Mientras se envía un pedido no se sale de su pantalla: la respuesta vacía el carrito de esta mesa
        if (m.enviando) return;
        const { accion, id, indice } = boton.dataset;
        if (evento.detail > 1 && !REPETIBLES.has(accion)) return;
        ACCIONES[accion]?.(actual, { id: Number(id), indice: Number(indice), boton });
    }

    for (const contenedor of [raiz, pestanas, hoja]) contenedor.addEventListener('click', alPulsar);

    // Tocar fuera de la ventana la cierra. El fondo es parte del <dialog>: solo ahí el toque es sobre él mismo
    hoja.addEventListener('click', (evento) => {
        if (evento.target === hoja) hoja.close();
    });
    hoja.addEventListener('close', () => {
        const m = ctx.sesion()?.mesero;
        if (m) Object.assign(m, { linea: null, htmlHoja: null });
        hoja.replaceChildren();
    });

    raiz.addEventListener('input', (evento) => {
        const campo = evento.target;
        const actual = ctx.sesion();
        const m = actual?.mesero;
        if (!m) return;
        if (campo.id === 'meseroBuscar') {
            m.busqueda = campo.value;
            dibujarCatalogo(actual);
        } else if (campo.dataset.campo === 'nota') {
            m.carrito = ponerNotaLibre(m.carrito, Number(campo.dataset.indice), campo.value);
            guardar(actual);
        }
    });

    return { iniciar, consultar, dibujar, ocultar, limpiar, cerrarSesion };
}
