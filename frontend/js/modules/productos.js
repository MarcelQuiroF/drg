import { authFetch } from '../api.js';
import { cargarImpresionPage } from './impresion.js';
import {
    cargarHTML,
    activarMenu,
    mostrarNotificacion,
    cerrarNotificacion,
    trabajando,
    textoCantidad,
    textoDinero
} from '../utils.js';
import { initMesas } from './mesas.js';
import { abrirMoverOrden } from './moverOrden.js';
import { abrirModalCobro, cerrarModalCobro } from './cobrar.js';
import { abrirDialogoDescuento } from './descuento.js';
import { resumenDeCuenta } from '../cuentaOrden.js';
import { pintarEtiquetaTamano } from '../tamanos.js';
import { generarClave } from '../puntos.js';
import { resultadosDelMenu, datosDeProducto, hayBusqueda, textoHallados } from '../menuDeLaCaja.js';
import { abrirConfirmandoReserva } from '../reservaMesa.js';
import { preguntarReserva } from './preguntarReserva.js';
import {
    MODO_ENTRADA,
    esLineaEntrada,
    modoDelLocal,
    textoModo,
    personasCargadas,
    textoLineaEntrada,
    opcionCambioModo,
    ajustarPersonas,
    mensajeDeError,
    avisoAlSumarPersonas
} from '../entrada.js';

let ORDEN_ACTUAL_ID = null;
// Promesa de la apertura en curso: mientras se abre la orden, los demás clics esperan a la
// misma petición en lugar de mandar otro POST /ordenes (#45)
let APERTURA_EN_CURSO = null;
// #282: clave de la apertura de la mesa elegida. Se reusa si el POST /ordenes falla sin respuesta: si
// el primero sí abrió la orden, el servidor la devuelve (repetido) en lugar de "mesa ocupada"
let CLAVE_APERTURA = null;
let ITEM_PARA_COMENTAR = null;
let ITEM_PARA_ELIMINAR = null;
// La orden abierta de la mesa (con su modo de cobro de juegos) y sus líneas de juegos, para decidir qué ofrece
// la sección de juegos y la franja del modo (#233). Salen de la API, no se calculan aquí.
let ORDEN_ACTUAL = null;
let LINEAS_JUEGOS = [];
// Cuenta las veces que se pide el detalle de la orden: solo se pinta la respuesta más nueva
let PEDIDO_DETALLE = 0;
// Los descuentos de la cuenta (lista_descuentos), para avisar antes de sumar personas a una entrada con descuento (#263)
let LISTA_DESCUENTOS = [];
// El menú (#432): la pestaña abierta, los dos catálogos ya pedidos (null mientras llegan) y el modo de cobro.
// Se piden al entrar y al cambiar de pestaña, para que un agotado reciente no quede a la vista
let PESTANA_ACTUAL = 'comida';
let CATALOGO = null;
let MODO_MENU = null;
let PEDIDO_CATALOGO = 0;

export const cargarProductosPage = async (mesaId) => {
    const cuerpo = document.getElementById('cuerpo');

    try {
        const response = await fetch('../html/productos.html');
        const html = await response.text();
        cuerpo.innerHTML = html;
        document.body.dataset.vista = 'productos';

        sessionStorage.setItem('mesaSeleccionada', mesaId);

        pintarTitulo(mesaId);

        ORDEN_ACTUAL_ID = null;
        ORDEN_ACTUAL = null;
        LINEAS_JUEGOS = [];
        LISTA_DESCUENTOS = [];
        APERTURA_EN_CURSO = null;
        CLAVE_APERTURA = generarClave();
        await verificarOrdenActiva(mesaId);
        inicializarEventosProductos();
        cargarProductos('comida');
    } catch (err) {
        console.error('Error cargando productos.html:', err);
    }
};

// El nombre que le puso el administrador (#433)
const pintarTitulo = async (mesaId) => {
    const titulo = document.querySelector('.titulo-mesa');
    if (!titulo) return;
    try {
        const res = await authFetch('/mesas');
        if (!res?.ok) return;
        const mesa = (await res.json()).find((m) => m.id === Number(mesaId));
        if (mesa) titulo.textContent = mesa.nombre;
    } catch (error) {
        console.error('Error leyendo la mesa:', error);
    }
};

const verificarOrdenActiva = async (mesaId) => {
    try {
        const res = await authFetch(`/ordenes?mesa_id=${mesaId}&finalizado=false`);
        if (res && res.ok) {
            const ordenes = await res.json();
            if (ordenes.length > 0) {
                ORDEN_ACTUAL_ID = ordenes[0].id;
                ORDEN_ACTUAL = ordenes[0];
                const notepad = document.getElementById('notepad-textarea');
                if (notepad) notepad.value = ordenes[0].notas || '';

                activarAcciones(true);
                await cargarDetalleOrden(ORDEN_ACTUAL_ID);
            } else {
                mostrarSinOrden();
            }
        }
    } catch (error) {
        console.error(error);
    }
};

const cargarProductos = async (pestana) => {
    const contenedor = document.getElementById('productos-container');
    if (!contenedor) return;
    PESTANA_ACTUAL = pestana;
    CATALOGO = null;
    const pedido = ++PEDIDO_CATALOGO;
    pintarCatalogo();

    try {
        const [resProductos, resJuegos, modo] = await Promise.all([
            authFetch('/productos'),
            authFetch('/juegos'),
            modoDeLaMesa()
        ]);
        if (!resProductos.ok || !resJuegos.ok) throw new Error('No se pudo leer el catálogo');
        const catalogo = { productos: await resProductos.json(), juegos: await resJuegos.json() };
        // Llegó tarde: ya se pidió otra pestaña
        if (pedido !== PEDIDO_CATALOGO) return;
        CATALOGO = catalogo;
        MODO_MENU = modo;
        pintarCatalogo();
    } catch (error) {
        if (pedido === PEDIDO_CATALOGO) contenedor.innerHTML = '<p class="productos-vacio">Error cargando datos.</p>';
        console.error(error);
    }
};

// El modo de cobro de los juegos de esta mesa: el de su orden abierta (la orden se queda con el modo con que
// empezó) o, si todavía no hay orden, el del local (GET /configuracion lo puede leer cualquier rol)
const modoDeLaMesa = async () => {
    if (ORDEN_ACTUAL) return ORDEN_ACTUAL;
    try {
        const res = await authFetch('/configuracion');
        if (res && res.ok) return modoDelLocal(await res.json());
    } catch (error) {
        console.error('Error leyendo el modo de cobro:', error);
    }
    return modoDelLocal(null);
};

// Los cinco botones de la orden (#433). Sin orden abierta van apagados: la nota de la mesa se perdía sin avisar
const activarAcciones = (activas) => {
    for (const boton of document.querySelectorAll('.acciones-orden > button, .cobrar')) boton.disabled = !activas;
};

const mostrarSinOrden = () => {
    PEDIDO_DETALLE++;
    ORDEN_ACTUAL_ID = null;
    ORDEN_ACTUAL = null;
    LINEAS_JUEGOS = [];
    LISTA_DESCUENTOS = [];
    document.getElementById('mesa-productos')?.replaceChildren();
    document.getElementById('sin-orden')?.removeAttribute('hidden');
    document.getElementById('resumen-orden')?.setAttribute('hidden', '');
    activarAcciones(false);
    pintarModoOrden();
    mostrarLiberarMesa(false);
};

// Cómo se cobran los juegos: el modo y, si se puede, el botón para cambiarlo
const pintarModoOrden = () => {
    const franja = document.getElementById('modo-orden');
    if (!franja) return;
    const boton = document.getElementById('btn-cambiar-modo');
    if (!ORDEN_ACTUAL) {
        franja.hidden = true;
        return;
    }
    document.getElementById('modo-orden-texto').textContent = textoModo(ORDEN_ACTUAL);
    const opcion = opcionCambioModo(ORDEN_ACTUAL, LINEAS_JUEGOS);
    boton.hidden = !opcion;
    boton.textContent = opcion ? opcion.texto : '';
    boton.dataset.modo = opcion ? opcion.modo : '';
    franja.hidden = false;
};

// PUT /ordenes/:id/modo-juegos. Los 409 (ORDEN_CON_JUEGOS, DIA_CERRADO…) se muestran con su mensaje
const cambiarModoOrden = async (modo) => {
    if (!ORDEN_ACTUAL_ID || !modo) return;
    try {
        const res = await authFetch(`/ordenes/${ORDEN_ACTUAL_ID}/modo-juegos`, {
            method: 'PUT',
            body: JSON.stringify({ modo })
        });
        if (!res) return;
        if (!res.ok) {
            const datos = await res.json().catch(() => ({}));
            mostrarNotificacion('Aviso', mensajeDeError(datos, 'No se pudo cambiar el modo de la orden.'));
            return;
        }
        await verificarOrdenActiva(sessionStorage.getItem('mesaSeleccionada'));
        pintarCatalogo();
    } catch (error) {
        console.error('Error cambiando el modo de cobro:', error);
    }
};

// La única tarjeta de la sección de juegos en modo entrada: contador de personas y "Guardar".
// El total de personas lo manda el POS y el precio y los montos, la API (RF-70).
const renderizarEntrada = (contenedor, precioEntrada) => {
    contenedor.innerHTML = '';
    let personas = personasCargadas(LINEAS_JUEGOS);

    const tarjeta = document.createElement('div');
    tarjeta.className = 'entrada-card';

    const titulo = document.createElement('h3');
    titulo.textContent = 'Entrada por persona';
    const precio = document.createElement('p');
    precio.className = 'precio-producto';
    precio.textContent = `Bs ${Number(precioEntrada ?? 0).toFixed(2)} por persona`;

    const contador = document.createElement('div');
    contador.className = 'entrada-contador';
    const btnMenos = document.createElement('button');
    btnMenos.type = 'button';
    btnMenos.className = 'entrada-btn';
    btnMenos.setAttribute('aria-label', 'Una persona menos');
    btnMenos.textContent = '−';
    const numero = document.createElement('span');
    numero.className = 'entrada-numero';
    const btnMas = document.createElement('button');
    btnMas.type = 'button';
    btnMas.className = 'entrada-btn';
    btnMas.setAttribute('aria-label', 'Una persona más');
    btnMas.textContent = '+';

    const btnGuardar = document.createElement('button');
    btnGuardar.type = 'button';
    btnGuardar.className = 'btn-primary entrada-guardar';
    btnGuardar.textContent = 'Guardar';

    const pintar = () => {
        numero.textContent = String(personas);
        // Sin cambios no hay nada que guardar
        btnGuardar.disabled = personas === personasCargadas(LINEAS_JUEGOS);
    };
    btnMenos.onclick = () => {
        personas = ajustarPersonas(personas, -1);
        pintar();
    };
    btnMas.onclick = () => {
        personas = ajustarPersonas(personas, 1);
        pintar();
    };
    btnGuardar.onclick = async () => {
        btnGuardar.disabled = true;
        const guardado = await trabajando(btnGuardar, () => guardarEntrada(personas));
        if (!guardado) pintar();
    };

    contador.append(btnMenos, numero, btnMas);
    tarjeta.append(titulo, precio, contador, btnGuardar);
    contenedor.appendChild(tarjeta);
    pintar();
};

// PUT /ordenes/:id/entrada con el TOTAL de personas (no "+1": repetirlo no cobra dos veces). Abre la orden si
// la mesa todavía no tiene. Devuelve true si se guardó.
const guardarEntrada = async (personas) => {
    // #263: con un descuento propio en la entrada, sumar personas se frena antes de mandarlo (el servidor
    // respondería 409 ITEM_CON_DESCUENTO con el mismo aviso)
    const aviso = avisoAlSumarPersonas(LINEAS_JUEGOS, LISTA_DESCUENTOS, personas);
    if (aviso) {
        mostrarNotificacion('Aviso', aviso);
        return false;
    }
    try {
        if (!ORDEN_ACTUAL_ID) {
            const ordenId = await abrirOrdenUnaVez(sessionStorage.getItem('mesaSeleccionada'));
            if (!ordenId) return false;
        }
        const res = await authFetch(`/ordenes/${ORDEN_ACTUAL_ID}/entrada`, {
            method: 'PUT',
            body: JSON.stringify({ personas })
        });
        if (!res) return false;
        if (!res.ok) {
            // 409: ITEM_PAGADO, ITEM_CON_DESCUENTO (#248, #263), ORDEN_POR_TAMANO, DIA_CERRADO, ORDEN_CON_DESCUENTOS…
            const datos = await res.json().catch(() => ({}));
            mostrarNotificacion('Aviso', mensajeDeError(datos, 'No se pudo guardar la entrada.'));
            return false;
        }
        await verificarOrdenActiva(sessionStorage.getItem('mesaSeleccionada'));
        pintarCatalogo();
        return true;
    } catch (error) {
        console.error('Error guardando la entrada:', error);
        return false;
    }
};

// Con las líneas "+" y "−" de la orden: manda el total nuevo, no la diferencia
const cambiarEntrada = async (item, cambio) => {
    const nuevas = ajustarPersonas(item.cantidad, cambio);
    if (nuevas === 0) {
        ITEM_PARA_ELIMINAR = { ...item, endpoint: '/ordenes-juegos' };
        abrirModalEliminar('Entrada');
        return;
    }
    await guardarEntrada(nuevas);
};

// Dibuja el menú con lo que ya se pidió: la pestaña abierta o, si hay algo escrito, la búsqueda en todo el menú.
// Agregar un producto repinta la orden, no esto: lo escrito y el foco se quedan donde están
const pintarCatalogo = () => {
    const contenedor = document.getElementById('productos-container');
    const hallados = document.getElementById('menu-hallados');
    if (!contenedor || !hallados) return;
    const texto = document.querySelector('.input-busqueda').value;
    const buscando = hayBusqueda(texto);

    // Buscando no hay pestaña abierta; al borrar el texto vuelve la que estaba
    document.querySelectorAll('.btn-categoria').forEach((btn) => {
        btn.setAttribute('aria-pressed', String(!buscando && btn.id === `btn-cat-${PESTANA_ACTUAL}`));
    });
    contenedor.innerHTML = '';
    hallados.textContent = '';
    if (!CATALOGO) {
        contenedor.innerHTML = '<p class="productos-cargando">Cargando...</p>';
        return;
    }

    // #233: en modo entrada no se ofrece el catálogo de juegos, solo la entrada por persona
    const modo = ORDEN_ACTUAL ?? MODO_MENU;
    if (!buscando && PESTANA_ACTUAL === 'juego' && modo.modo_juegos === MODO_ENTRADA) {
        renderizarEntrada(contenedor, modo.precio_entrada);
        return;
    }

    const resultados = resultadosDelMenu(CATALOGO, { texto, pestana: PESTANA_ACTUAL, modo });
    if (buscando) hallados.textContent = textoHallados(resultados.length, texto);
    else if (resultados.length === 0) contenedor.innerHTML = '<p class="productos-vacio">No hay items disponibles.</p>';

    const template = document.getElementById('template-producto-card');
    resultados.forEach((resultado) => {
        const { item } = resultado;
        const esJuego = resultado.pestana === 'juego';
        const datos = datosDeProducto(resultado, buscando);
        const clon = template.content.cloneNode(true);

        clon.querySelector('.nombre-producto').textContent = datos.nombre;
        const detalle = clon.querySelector('.detalle-producto');
        detalle.textContent = datos.detalle;
        detalle.hidden = !datos.detalle;
        clon.querySelector('.precio-producto').textContent = datos.precio;
        pintarEtiquetaTamano(clon.querySelector('.etiqueta-tamano'), esJuego ? item.tamano : null);

        const tarjeta = clon.querySelector('.producto-card');
        tarjeta.setAttribute('aria-label', datos.hablado);
        tarjeta.onclick = () => agregarItemAOrden(item, esJuego);

        contenedor.appendChild(clon);
    });
};

// Abre la orden de la mesa una sola vez aunque haya varios clics seguidos. Devuelve el id
// de la orden, o null si el servidor la rechazó (mesa ocupada, desactivada…) o si la mesa está reservada y el
// personal canceló (#49). El aviso no abrió nada, así que el segundo pedido lleva la misma clave.
const abrirOrdenUnaVez = (mesaId) => {
    if (!APERTURA_EN_CURSO) {
        APERTURA_EN_CURSO = (async () => {
            CLAVE_APERTURA ??= generarClave();
            const respuesta = await abrirConfirmandoReserva(async (reservaId) => {
                const res = await authFetch('/ordenes', {
                    method: 'POST',
                    body: JSON.stringify({
                        mesa_id: mesaId,
                        clave: CLAVE_APERTURA,
                        ...(reservaId ? { reserva_id: reservaId } : {})
                    })
                });
                return { ok: res.ok, datos: await res.json().catch(() => ({})) };
            }, preguntarReserva);
            if (!respuesta) return null;
            const { ok, datos: dataOrden } = respuesta;
            if (!ok) {
                if (dataOrden.codigo === 'CLAVE_USADA') CLAVE_APERTURA = null;
                mostrarNotificacion('Error', dataOrden.message || 'No se pudo abrir la mesa.');
                return null;
            }
            ORDEN_ACTUAL_ID = dataOrden.orden.id;
            CLAVE_APERTURA = null; // abierta: la próxima apertura (otra orden) lleva otra clave
            return ORDEN_ACTUAL_ID;
        })().finally(() => {
            APERTURA_EN_CURSO = null;
        });
    }
    return APERTURA_EN_CURSO;
};

const agregarItemAOrden = async (item, esJuego) => {
    try {
        if (!ORDEN_ACTUAL_ID) {
            const mesaId = sessionStorage.getItem('mesaSeleccionada');
            const ordenId = await abrirOrdenUnaVez(mesaId);
            if (!ordenId) return;
        }

        const endpoint = esJuego ? '/ordenes-juegos' : '/ordenes-productos';
        const body = {
            orden_id: ORDEN_ACTUAL_ID,
            cantidad: 1,
            comentario: ''
        };

        if (esJuego) body.juego_id = item.id;
        else body.producto_id = item.id;

        const resItem = await authFetch(endpoint, {
            method: 'POST',
            body: JSON.stringify(body)
        });

        if (resItem.ok) {
            verificarOrdenActiva(sessionStorage.getItem('mesaSeleccionada'));
        } else {
            mostrarNotificacion('Error', 'No se pudo agregar el producto.');
            // La orden pudo quedar recién abierta aunque el producto no entró: la pantalla tiene que mostrarla
            verificarOrdenActiva(sessionStorage.getItem('mesaSeleccionada'));
        }
    } catch (error) {
        console.error('Error agregando item:', error);
    }
};

// La resta de la cuenta: subtotal, cada descuento con su papelera y total (textContent no interpreta HTML).
// Quitar un canje devuelve las monedas, y el servidor pide el permiso (puntos.canjear).
const pintarResumen = (ordenId, cuenta) => {
    const resumen = resumenDeCuenta(cuenta);
    document.getElementById('fila-subtotal').hidden = !resumen.subtotal;
    document.getElementById('subtotal-mesa').textContent = resumen.subtotal ?? '';
    document.getElementById('total-mesa').textContent = resumen.total;
    const falta = document.getElementById('falta-mesa');
    falta.hidden = !resumen.pagado;
    falta.textContent = resumen.pagado ?? '';

    const template = document.getElementById('template-descuento-orden');
    const filas = resumen.descuentos.map((desc) => {
        const fila = template.content.firstElementChild.cloneNode(true);
        fila.classList.toggle('es-canje', desc.canje);
        fila.querySelector('.descuento-texto').textContent = desc.texto;
        fila.querySelector('.descuento-monto').textContent = desc.monto;
        const boton = fila.querySelector('.btn-quitar-descuento');
        boton.title = desc.canje ? 'Quitar el canje (devuelve las Dragomonedas)' : 'Eliminar descuento';
        boton.setAttribute('aria-label', boton.title);
        boton.dataset.focoClave = `descuento-${desc.id}`;
        boton.onclick = () => prepararEliminacionDescuento(ordenId, desc.id, desc.motivo);
        return fila;
    });
    document.getElementById('descuentos-mesa').replaceChildren(...filas);
    document.getElementById('resumen-orden').hidden = false;
};

// Pinta las líneas y la cuenta de la orden. Se borra lo anterior recién cuando llega la respuesta: así dos pedidos
// seguidos no duplican las líneas
const cargarDetalleOrden = async (ordenId) => {
    const contenedor = document.getElementById('mesa-productos');
    if (!contenedor) return;
    const pedido = ++PEDIDO_DETALLE;
    const panel = contenedor.closest('.cuerpo-productos');

    const template = document.getElementById('template-item-orden');

    try {
        // Los descuentos y los totales salen de la cuenta de la API (#251): ningún total se calcula en el navegador.
        const [resProd, resJuegos, resCuenta] = await Promise.all([
            authFetch(`/ordenes-productos?orden_id=${ordenId}`),
            authFetch(`/ordenes-juegos?orden_id=${ordenId}`),
            authFetch(`/ordenes/${ordenId}/cuenta`)
        ]);
        if (pedido !== PEDIDO_DETALLE) return;

        let items = [];

        if (resProd.ok) {
            const prods = await resProd.json();
            items = items.concat(
                prods.map((i) => ({
                    id: i.id,
                    nombre: i.Producto.nombre,
                    precio: i.precio_unitario,
                    cantidad: i.cantidad,
                    comentario: i.comentario,
                    tipo: 'producto'
                }))
            );
        }

        if (resJuegos.ok) {
            const juegos = await resJuegos.json();
            LINEAS_JUEGOS = juegos;
            items = items.concat(
                juegos.map((j) =>
                    // La entrada por persona no tiene juego (#231): no se lee j.Juego.nombre
                    esLineaEntrada(j)
                        ? {
                              id: j.id,
                              nombre: 'Entrada',
                              precio: j.precio_unitario,
                              cantidad: j.cantidad,
                              comentario: j.comentario,
                              tipo: 'entrada',
                              textoLinea: textoLineaEntrada(j)
                          }
                        : {
                              id: j.id,
                              nombre: j.Juego.nombre,
                              precio: j.precio_unitario,
                              cantidad: j.cantidad,
                              comentario: j.comentario,
                              tipo: 'juego'
                          }
                )
            );
        }
        const cuenta = resCuenta.ok ? await resCuenta.json() : null;
        if (pedido !== PEDIDO_DETALLE) return;
        LISTA_DESCUENTOS = cuenta?.lista_descuentos ?? [];
        pintarModoOrden();

        // #44: una orden vacía no se borra sola; el botón la borra y libera la mesa
        mostrarLiberarMesa(items.length === 0);

        // La cuenta se vuelve a pintar tras cada cambio: el foco del teclado vuelve al mismo botón
        const focoClave = panel.contains(document.activeElement) ? document.activeElement.dataset.focoClave : null;

        const filas = items.map((item) => {
            const clon = template.content.cloneNode(true);

            const esEntrada = item.tipo === 'entrada';
            clon.querySelector('.item-texto').textContent = esEntrada
                ? item.textoLinea
                : textoCantidad(item.cantidad, item.nombre);
            // El precio es el que se guardó al agregar la línea
            clon.querySelector('.item-subtotal').textContent = textoDinero(item.precio * item.cantidad);

            const nombreAccesible = esEntrada ? 'la entrada' : item.nombre;
            const btnComentario = clon.querySelector('.btn-comentario');
            const nota = item.comentario?.trim() ?? '';
            if (nota !== '') {
                clon.querySelector('.item-comentario-texto').textContent = nota;
                clon.querySelector('.btn-comentario i').className = 'fa-solid fa-comment';
                btnComentario.classList.add('con-comentario');
            }
            btnComentario.onclick = () => {
                ITEM_PARA_COMENTAR = { id: item.id, tipo: item.tipo };
                abrirModalComentario(item.comentario || '');
            };

            // Cada botón dice de qué ítem es, y lleva una clave para recuperar el foco
            for (const [clase, etiqueta] of [
                ['btn-restar', `Restar 1 a ${nombreAccesible}`],
                ['btn-sumar', `Sumar 1 a ${nombreAccesible}`],
                [
                    'btn-comentario',
                    nota ? `Cambiar la nota de ${nombreAccesible}: ${nota}` : `Agregar nota a ${nombreAccesible}`
                ]
            ]) {
                const boton = clon.querySelector(`.${clase}`);
                boton.setAttribute('aria-label', etiqueta);
                boton.title = etiqueta;
                boton.dataset.focoClave = `${clase}-${item.tipo}-${item.id}`;
            }

            clon.querySelector('.btn-restar').onclick = () => gestionarCantidad(item, -1);

            // La entrada se cambia con el total de personas (PUT /entrada), no con el PUT de juegos (#42)
            if (esEntrada) {
                btnComentario.hidden = true;
                const btnSumar = clon.querySelector('.btn-sumar');
                btnSumar.hidden = false;
                btnSumar.onclick = () => cambiarEntrada(item, 1);
            }
            return clon;
        });
        contenedor.replaceChildren(...filas);
        document.getElementById('sin-orden').hidden = true;

        if (cuenta) pintarResumen(ordenId, cuenta);
        else {
            document.getElementById('total-mesa').textContent = '—';
            document.getElementById('resumen-orden').hidden = false;
        }
        if (focoClave) panel.querySelector(`[data-foco-clave="${focoClave}"]`)?.focus();
    } catch (error) {
        console.error('Error cargando detalle:', error);
    }
};

const prepararEliminacionDescuento = (ordenId, descuentoId, nombreDescuento) => {
    ITEM_PARA_ELIMINAR = {
        id: descuentoId,
        ordenId: ordenId,
        nombre: nombreDescuento,
        tipo: 'descuento'
    };

    abrirModalEliminar(nombreDescuento);
};

const guardarComentario = async (itemId, tipo, comentario) => {
    try {
        const endpoint = tipo === 'producto' ? `/ordenes-productos/${itemId}` : `/ordenes-juegos/${itemId}`;

        const res = await authFetch(endpoint, {
            method: 'PUT',
            body: JSON.stringify({ comentario: comentario })
        });

        if (res.ok) {
            cargarDetalleOrden(ORDEN_ACTUAL_ID);
        } else {
            // #202: con unidades ya empezadas en cocina el servidor responde 409 y explica por qué
            const error = await res.json().catch(() => ({}));
            mostrarNotificacion('Error', error.message || 'Hubo un problema al guardar la nota del producto.');
        }
    } catch (error) {
        console.error('Error guardando comentario:', error);
    }
};

const gestionarCantidad = async (item, cambio) => {
    if (item.tipo === 'entrada') return cambiarEntrada(item, cambio);
    try {
        const nuevaCantidad = item.cantidad + cambio;
        const endpoint = item.tipo === 'producto' ? '/ordenes-productos' : '/ordenes-juegos';

        if (nuevaCantidad > 0) {
            const res = await authFetch(`${endpoint}/${item.id}`, {
                method: 'PUT',
                body: JSON.stringify({ cantidad: nuevaCantidad })
            });
            if (res.ok) verificarOrdenActiva(sessionStorage.getItem('mesaSeleccionada'));
            else {
                // 409: ITEM_PAGADO, ITEM_CON_DESCUENTO (#248), unidades que cocina ya empezó…
                const datos = await res.json().catch(() => ({}));
                mostrarNotificacion('Aviso', datos.message || 'No se pudo cambiar la cantidad.');
            }
        } else {
            ITEM_PARA_ELIMINAR = { ...item, endpoint };
            abrirModalEliminar(item.nombre);
        }
    } catch (error) {
        console.error('Error gestionando cantidad:', error);
    }
};

const initNotepadLogic = () => {
    const btn = document.getElementById('btn-notepad');
    const modal = document.getElementById('notepad-modal');
    const textarea = document.getElementById('notepad-textarea');
    const closeBtn = document.getElementById('close-notepad');

    const closeAndSave = async () => {
        if (!modal.classList.contains('notepad-visible')) return;

        modal.classList.remove('notepad-visible');

        if (ORDEN_ACTUAL_ID && textarea) {
            try {
                await authFetch(`/ordenes/${ORDEN_ACTUAL_ID}`, {
                    method: 'PUT',
                    body: JSON.stringify({ notas: textarea.value })
                });
            } catch (err) {
                console.error('Failed to save notes:', err);
            }
        }
    };

    if (btn)
        btn.onclick = (e) => {
            e.stopPropagation();
            modal.classList.toggle('notepad-visible');
            if (modal.classList.contains('notepad-visible')) textarea.focus();
        };

    if (closeBtn)
        closeBtn.onclick = (e) => {
            e.stopPropagation();
            closeAndSave();
        };
};

const abrirModalComentario = (comentarioActual) => {
    const modal = document.getElementById('comment-modal');
    const overlay = document.getElementById('modal-overlay');
    const textarea = document.getElementById('comment-textarea');

    textarea.value = comentarioActual;
    modal.classList.add('custom-modal-visible');
    overlay.classList.add('modal-overlay-visible');
    textarea.focus();
};

const cerrarModalComentario = () => {
    document.getElementById('comment-modal').classList.remove('custom-modal-visible');
    document.getElementById('modal-overlay').classList.remove('modal-overlay-visible');
    ITEM_PARA_COMENTAR = null;
};

// #44: quitar el último ítem ya no cierra ni borra la orden (antes se borraba sin registro): queda
// vacía y el botón "Liberar mesa" la borra
const abrirModalEliminar = (nombreProducto) => {
    const modal = document.getElementById('delete-modal');
    const overlay = document.getElementById('modal-overlay');
    const message = document.getElementById('delete-modal-message');

    message.textContent = `¿Eliminar "${nombreProducto}" de la orden?`;

    modal.classList.add('custom-modal-visible');
    overlay.classList.add('modal-overlay-visible');
};

const mostrarLiberarMesa = (visible) => {
    const boton = document.getElementById('btn-liberar-mesa');
    if (boton) boton.hidden = !visible;
};

const cerrarModalEliminar = () => {
    document.getElementById('delete-modal').classList.remove('custom-modal-visible');
    document.getElementById('modal-overlay').classList.remove('modal-overlay-visible');
    ITEM_PARA_ELIMINAR = null;
};

const inicializarEventosProductos = () => {
    // Elegir una pestaña borra lo buscado
    for (const pestana of ['comida', 'bebida', 'juego']) {
        document.getElementById(`btn-cat-${pestana}`).onclick = () => {
            document.querySelector('.input-busqueda').value = '';
            cargarProductos(pestana);
        };
    }

    const inputBusqueda = document.querySelector('.input-busqueda');
    if (inputBusqueda) inputBusqueda.oninput = pintarCatalogo;

    initNotepadLogic();

    // En el celular el menú va debajo de la orden: este botón baja hasta él (#433)
    const btnAgregar = document.getElementById('btn-ir-al-menu');
    if (btnAgregar)
        btnAgregar.onclick = () => {
            const titulo = document.getElementById('titulo-menu');
            titulo.focus({ preventScroll: true });
            titulo.scrollIntoView({ block: 'start' });
        };

    const btnCambiarModo = document.getElementById('btn-cambiar-modo');
    if (btnCambiarModo)
        btnCambiarModo.onclick = () => trabajando(btnCambiarModo, () => cambiarModoOrden(btnCambiarModo.dataset.modo));

    // MODAL DE COMENTARIO
    const btnSaveComment = document.getElementById('btn-save-comment');
    if (btnSaveComment)
        btnSaveComment.onclick = async () => {
            if (ITEM_PARA_COMENTAR) {
                const nuevoComentario = document.getElementById('comment-textarea').value;
                await trabajando(btnSaveComment, () =>
                    guardarComentario(ITEM_PARA_COMENTAR.id, ITEM_PARA_COMENTAR.tipo, nuevoComentario)
                );
                cerrarModalComentario();
            }
        };
    const btnCancelComment = document.getElementById('btn-cancel-comment');
    if (btnCancelComment) btnCancelComment.onclick = cerrarModalComentario;
    const closeCommentModal = document.getElementById('close-comment-modal');
    if (closeCommentModal) closeCommentModal.onclick = cerrarModalComentario;

    // DESCUENTO (#251): el mismo diálogo que usa el modal de cobro. Toda la cuenta o un ítem, y canje de Dragomonedas
    const btnDescuento = document.querySelector('.agregar-descuento');
    if (btnDescuento) {
        btnDescuento.onclick = () => {
            if (!ORDEN_ACTUAL_ID) return mostrarNotificacion('Aviso', 'Debes seleccionar una mesa con orden activa.');
            abrirDialogoDescuento({
                ordenId: ORDEN_ACTUAL_ID,
                alAplicar: () => verificarOrdenActiva(sessionStorage.getItem('mesaSeleccionada'))
            });
        };
    }

    // COBRAR (#36): cuenta por persona, por ítems o por monto. El total sale de la API (P10)
    const btnCobrar = document.querySelector('.cobrar');
    if (btnCobrar) {
        btnCobrar.onclick = () => {
            if (!ORDEN_ACTUAL_ID) return mostrarNotificacion('Aviso', 'No hay orden activa para cobrar.');
            abrirModalCobro(ORDEN_ACTUAL_ID, {
                alCobrar: (mensaje) => {
                    mostrarNotificacion('¡Éxito!', mensaje, false);
                    cargarHTML('../html/mesas.html', initMesas);
                    activarMenu('menu-mesas');
                    sessionStorage.removeItem('mesaSeleccionada');
                },
                alCambiar: () => verificarOrdenActiva(sessionStorage.getItem('mesaSeleccionada'))
            });
        };
    }

    // IMPRESIÓN
    const btnImprimir = document.querySelector('.imprimir');
    if (btnImprimir) {
        btnImprimir.onclick = () => {
            if (!ORDEN_ACTUAL_ID) return mostrarNotificacion('Aviso', 'No hay productos para imprimir.');
            const mesaId = sessionStorage.getItem('mesaSeleccionada');
            cargarImpresionPage(ORDEN_ACTUAL_ID, mesaId);
        };
    }

    // MODAL DE ELIMINAR ITEM
    const btnConfirmDelete = document.getElementById('btn-confirm-delete');
    if (btnConfirmDelete)
        btnConfirmDelete.onclick = async () => {
            if (ITEM_PARA_ELIMINAR) {
                btnConfirmDelete.setAttribute('aria-busy', 'true');
                try {
                    let res;
                    if (ITEM_PARA_ELIMINAR.tipo === 'descuento') {
                        res = await authFetch(
                            `/ordenes/${ITEM_PARA_ELIMINAR.ordenId}/descuento/${ITEM_PARA_ELIMINAR.id}`,
                            { method: 'DELETE' }
                        );
                    } else {
                        res = await authFetch(`${ITEM_PARA_ELIMINAR.endpoint}/${ITEM_PARA_ELIMINAR.id}`, {
                            method: 'DELETE'
                        });
                    }

                    if (res.ok) {
                        verificarOrdenActiva(sessionStorage.getItem('mesaSeleccionada'));
                    } else {
                        // 409: unidades pagadas, empezadas en cocina o un descuento que quedaría solo (#44)
                        const data = await res.json().catch(() => ({}));
                        mostrarNotificacion('Aviso', data.message || 'No se pudo quitar el ítem.');
                    }
                } catch (error) {
                    console.error('Error al eliminar:', error);
                } finally {
                    btnConfirmDelete.removeAttribute('aria-busy');
                    cerrarModalEliminar();
                }
            }
        };
    // LIBERAR MESA (#44): borra la orden vacía. El servidor la rechaza (409) si tiene cobros o algo
    // que cocina ya empezó
    const btnLiberar = document.getElementById('btn-liberar-mesa');
    if (btnLiberar)
        btnLiberar.onclick = async () => {
            if (!ORDEN_ACTUAL_ID) return;
            const res = await trabajando(btnLiberar, () =>
                authFetch(`/ordenes/${ORDEN_ACTUAL_ID}`, { method: 'DELETE' })
            );
            if (!res) return;
            if (res.ok) {
                ORDEN_ACTUAL_ID = null;
                cargarHTML('../html/mesas.html', initMesas);
                activarMenu('menu-mesas');
                sessionStorage.removeItem('mesaSeleccionada');
            } else {
                const data = await res.json().catch(() => ({}));
                mostrarNotificacion('Aviso', data.message || 'No se pudo liberar la mesa.');
            }
        };
    const btnCancelDelete = document.getElementById('btn-cancel-delete');
    if (btnCancelDelete) btnCancelDelete.onclick = cerrarModalEliminar;

    // NUEVO: Funcionalidad de la X en Eliminar
    const closeDeleteModal = document.getElementById('close-delete-modal');
    if (closeDeleteModal) closeDeleteModal.onclick = cerrarModalEliminar;

    // MOVER LA ORDEN A OTRA MESA (#38): después de moverla, la vista pasa a la mesa nueva
    const btnMover = document.getElementById('btn-mover-orden');
    if (btnMover)
        btnMover.onclick = () =>
            abrirMoverOrden(ORDEN_ACTUAL_ID, sessionStorage.getItem('mesaSeleccionada'), (mesaDestino) =>
                cargarProductosPage(mesaDestino)
            );

    // OVERLAY GLOBAL
    const overlay = document.getElementById('modal-overlay');
    if (overlay)
        overlay.onclick = () => {
            cerrarNotificacion();
            cerrarModalComentario();
            cerrarModalEliminar();
            cerrarModalCobro();
        };
};
