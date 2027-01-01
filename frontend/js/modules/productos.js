import { authFetch } from '../api.js';
import { cargarImpresionPage } from './impresion.js';
import {
    cargarHTML,
    activarMenu,
    mostrarNotificacion,
    cerrarNotificacion,
    trabajando,
    textoCantidad,
    textoDinero,
    textoMesa
} from '../utils.js';
import { initMesas } from './mesas.js';
import { abrirMoverOrden } from './moverOrden.js';
import { abrirModalCobro } from './cobrar.js';
import { abrirDialogoDescuento } from './descuento.js';
import { resumenDeCuenta } from '../cuentaOrden.js';
import { pintarEtiquetaTamano } from '../tamanos.js';
import { generarClave } from '../puntos.js';
import { resultadosDelMenu, datosDeProducto, hayBusqueda, textoHallados } from '../menuDeLaCaja.js';
import { abrirConfirmandoReserva } from '../reservaMesa.js';
import { preguntarReserva } from './preguntarReserva.js';
import { prepararDialogo } from './dialogo.js';
import { ITEM_EN_PREPARACION, textoNoSePuedeQuitar, textoQuitar } from '../ventanasOrden.js';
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

// "Mesa 1" (#521). Las ventanas de la orden leen de aquí cómo se llama la mesa
const pintarTitulo = async (mesaId) => {
    const titulo = document.querySelector('.titulo-mesa');
    if (!titulo) return;
    try {
        const res = await authFetch('/mesas');
        if (!res?.ok) return;
        const mesa = (await res.json()).find((m) => m.id === Number(mesaId));
        if (mesa) titulo.textContent = textoMesa(mesa);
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
            const mesaId = sessionStorage.getItem('mesaSeleccionada');
            const apertura = await abrirOrdenUnaVez(mesaId, { personas });
            if (apertura === CON_ITEM) {
                await verificarOrdenActiva(mesaId);
                pintarCatalogo();
                return true;
            }
            if (apertura !== YA_ABIERTA) return false;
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
        abrirModalEliminar();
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
        const foto = clon.querySelector('.foto-producto');
        foto.onerror = () => {
            foto.onerror = null;
            foto.src = datos.dibujo;
        };
        foto.src = datos.foto;
        tarjeta.setAttribute('aria-label', datos.hablado);
        tarjeta.onclick = () => agregarItemAOrden(item, esJuego);

        contenedor.appendChild(clon);
    });
};

const volverAMesas = () => {
    cargarHTML('../html/mesas.html', initMesas);
    activarMenu('menu-mesas');
    sessionStorage.removeItem('mesaSeleccionada');
};

const preguntarPorLaReserva = (reserva) =>
    preguntarReserva(reserva, {
        mesa: document.querySelector('.titulo-mesa').textContent,
        alElegirOtra: volverAMesas
    });

// Cómo terminó de abrirse la mesa (#549)
const CON_ITEM = 'CON_ITEM'; // se abrió y el primer ítem ya quedó guardado
const YA_ABIERTA = 'YA_ABIERTA'; // la orden existe, pero este ítem todavía hay que agregarlo
const RECHAZADA = 'RECHAZADA'; // el servidor dijo que no y no guardó nada; el motivo ya está en pantalla
const CANCELADA = 'CANCELADA'; // la mesa está reservada y el personal eligió otra (#49)

// El menú se cargó con otra forma de cobrar los juegos: hay que pedirlo de nuevo
const CAMBIO_EL_MODO = ['ORDEN_EN_MODO_ENTRADA', 'ORDEN_POR_TAMANO'];

// POST /ordenes con lo primero que se pide (#549): el servidor guarda los dos o ninguno. Antes iban en dos
// peticiones y, si el producto se rechazaba, la mesa quedaba abierta con una orden vacía.
const abrirOrden = async (mesaId, primerItem) => {
    CLAVE_APERTURA ??= generarClave();
    const respuesta = await abrirConfirmandoReserva(async (reservaId) => {
        const res = await authFetch('/ordenes', {
            method: 'POST',
            body: JSON.stringify({
                mesa_id: mesaId,
                clave: CLAVE_APERTURA,
                primer_item: primerItem,
                ...(reservaId ? { reserva_id: reservaId } : {})
            })
        });
        return { ok: res.ok, datos: await res.json().catch(() => ({})) };
    }, preguntarPorLaReserva);
    if (!respuesta) return CANCELADA;

    const { ok, datos } = respuesta;
    if (ok) {
        ORDEN_ACTUAL_ID = datos.orden.id;
        CLAVE_APERTURA = null; // abierta: la próxima apertura (otra orden) lleva otra clave
        return CON_ITEM;
    }
    if (datos.codigo === 'CLAVE_USADA') {
        // Un toque anterior sí abrió la mesa con otro producto, pero su respuesta se perdió: se sigue en esa orden
        CLAVE_APERTURA = null;
        await verificarOrdenActiva(mesaId);
        if (ORDEN_ACTUAL_ID) return YA_ABIERTA;
    }
    mostrarNotificacion('Aviso', mensajeDeError(datos, 'No se pudo abrir la mesa.'));
    if (CAMBIO_EL_MODO.includes(datos.codigo)) cargarProductos(PESTANA_ACTUAL);
    return RECHAZADA;
};

// Abre la orden una sola vez aunque haya varios toques seguidos (#45): los demás esperan al primero. Si al primero
// le rechazaron su ítem, la mesa sigue libre y el siguiente la abre con el suyo.
const abrirOrdenUnaVez = async (mesaId, primerItem) => {
    while (APERTURA_EN_CURSO) {
        if ((await APERTURA_EN_CURSO) === CANCELADA) return CANCELADA;
    }
    if (ORDEN_ACTUAL_ID) return YA_ABIERTA;
    APERTURA_EN_CURSO = abrirOrden(mesaId, primerItem).finally(() => {
        APERTURA_EN_CURSO = null;
    });
    return APERTURA_EN_CURSO;
};

const agregarItemAOrden = async (item, esJuego) => {
    const mesaId = sessionStorage.getItem('mesaSeleccionada');
    const pedido = { [esJuego ? 'juego_id' : 'producto_id']: item.id, cantidad: 1, comentario: '' };
    try {
        if (!ORDEN_ACTUAL_ID) {
            const apertura = await abrirOrdenUnaVez(mesaId, pedido);
            if (apertura === CON_ITEM) verificarOrdenActiva(mesaId);
            if (apertura !== YA_ABIERTA) return;
        }

        const res = await authFetch(esJuego ? '/ordenes-juegos' : '/ordenes-productos', {
            method: 'POST',
            body: JSON.stringify({ orden_id: ORDEN_ACTUAL_ID, ...pedido })
        });
        if (!res.ok) {
            // El servidor dice por qué: sin tamaño, agotado, orden ya cobrada, día cerrado… (#549)
            const datos = await res.json().catch(() => ({}));
            mostrarNotificacion('Aviso', mensajeDeError(datos, 'No se pudo agregar el producto.'));
        }
        // También si falló: la orden pudo cambiar desde otro equipo
        verificarOrdenActiva(mesaId);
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
                    zona: i.Producto.zona,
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
                abrirModalComentario(item);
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
        tipo: 'descuento',
        monedas: LISTA_DESCUENTOS.find((d) => d.id === descuentoId)?.canje?.monedas
    };

    abrirModalEliminar();
};

// Devuelve null si se guardó, o lo que hay que mostrar en la ventana
const guardarComentario = async (itemId, tipo, comentario) => {
    try {
        const endpoint = tipo === 'producto' ? `/ordenes-productos/${itemId}` : `/ordenes-juegos/${itemId}`;

        const res = await authFetch(endpoint, {
            method: 'PUT',
            body: JSON.stringify({ comentario: comentario })
        });
        if (res.ok) return null;
        // #202: con unidades ya empezadas el servidor responde 409 y explica por qué
        const error = await res.json().catch(() => ({}));
        return error.message || 'Hubo un problema al guardar la nota del producto.';
    } catch (error) {
        console.error('Error guardando comentario:', error);
        return 'No se pudo guardar la nota. Revisa la conexión.';
    }
};

// 409 al bajar o quitar algo que cocina o cafetería ya empezó (RF-76): se dice cuál, quién y cómo seguir.
// Devuelve false si el error es otro.
const avisarSiEmpezado = (item, datos) => {
    if (datos.codigo !== ITEM_EN_PREPARACION) return false;
    const { titulo, hecho, salida } = textoNoSePuedeQuitar(item, datos.empezadas);
    document.getElementById('empezado-titulo').textContent = titulo;
    document.getElementById('empezado-hecho').textContent = hecho;
    document.getElementById('empezado-salida').textContent = salida;
    document.getElementById('empezado-modal').showModal();
    return true;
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
                // 409: ITEM_PAGADO, ITEM_CON_DESCUENTO (#248), unidades ya empezadas…
                const datos = await res.json().catch(() => ({}));
                if (!avisarSiEmpezado(item, datos))
                    mostrarNotificacion('Aviso', datos.message || 'No se pudo cambiar la cantidad.');
            }
        } else {
            ITEM_PARA_ELIMINAR = { ...item, endpoint };
            abrirModalEliminar();
        }
    } catch (error) {
        console.error('Error gestionando cantidad:', error);
    }
};

// La nota de la mesa: se guarda con su botón, con la × y con Escape. Si no se pudo, la ventana lo dice y no se cierra
const initNotepadLogic = () => {
    const boton = document.getElementById('btn-notepad');
    const dialogo = document.getElementById('notepad-modal');
    const textarea = document.getElementById('notepad-textarea');
    const guardar = document.getElementById('btn-save-notepad');
    const descartar = document.getElementById('btn-descartar-notepad');
    const error = document.getElementById('notepad-error');
    const cerrar = dialogo.querySelector('.ventana-cerrar');
    let guardando = false;

    const guardarYCerrar = async () => {
        if (guardando) return;
        // Sin cambios no hay nada que guardar
        if (textarea.value === (ORDEN_ACTUAL?.notas || '')) return dialogo.close();
        guardando = true;
        error.hidden = true;
        const notas = textarea.value;
        let mensaje = null;
        try {
            const res = await trabajando(guardar, () =>
                authFetch(`/ordenes/${ORDEN_ACTUAL_ID}`, { method: 'PUT', body: JSON.stringify({ notas }) })
            );
            if (!res.ok) mensaje = (await res.json().catch(() => ({}))).message || 'No se pudo guardar la nota.';
        } catch (fallo) {
            console.error('Error guardando la nota de la mesa:', fallo);
            mensaje = 'No se pudo guardar la nota. Revisa la conexión.';
        }
        guardando = false;
        if (!mensaje) {
            if (ORDEN_ACTUAL) ORDEN_ACTUAL.notas = notas;
            dialogo.close();
            return;
        }
        error.textContent = mensaje;
        error.hidden = false;
        // ⚠ No estaba dibujado: sin esta salida, un fallo que se repite dejaría la ventana trabada
        descartar.hidden = false;
    };

    boton.onclick = () => {
        textarea.value = ORDEN_ACTUAL?.notas || '';
        error.hidden = true;
        descartar.hidden = true;
        document.getElementById('notepad-titulo').textContent =
            `Nota de ${document.querySelector('.titulo-mesa').textContent}`;
        dialogo.showModal();
    };
    guardar.onclick = guardarYCerrar;
    cerrar.onclick = guardarYCerrar;
    descartar.onclick = () => dialogo.close();
    dialogo.addEventListener('cancel', (e) => {
        e.preventDefault();
        guardarYCerrar();
    });
};

const abrirModalComentario = ({ nombre, tipo, comentario }) => {
    document.getElementById('comment-titulo').textContent = `Nota para ${nombre}`;
    // A un juego no lo prepara nadie
    document.getElementById('comment-ayuda').hidden = tipo !== 'producto';
    document.getElementById('comment-error').hidden = true;
    document.getElementById('comment-textarea').value = comentario || '';
    document.getElementById('comment-modal').showModal();
};

// #44: quitar el último ítem ya no cierra ni borra la orden (antes se borraba sin registro): queda
// vacía y el botón "Liberar mesa" la borra
const abrirModalEliminar = () => {
    const { titulo, texto, boton } = textoQuitar(ITEM_PARA_ELIMINAR);
    document.getElementById('quitar-titulo').textContent = titulo;
    document.getElementById('quitar-texto').textContent = texto;
    document.getElementById('btn-confirm-delete').textContent = boton;
    document.getElementById('quitar-modal').showModal();
};

const mostrarLiberarMesa = (visible) => {
    const boton = document.getElementById('btn-liberar-mesa');
    if (boton) boton.hidden = !visible;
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

    // VENTANAS DE LA ORDEN (#434)
    for (const id of ['comment-modal', 'quitar-modal', 'empezado-modal']) prepararDialogo(document.getElementById(id));

    const btnSaveComment = document.getElementById('btn-save-comment');
    btnSaveComment.onclick = async () => {
        if (!ITEM_PARA_COMENTAR) return;
        const { id, tipo } = ITEM_PARA_COMENTAR;
        const nuevoComentario = document.getElementById('comment-textarea').value;
        const mensaje = await trabajando(btnSaveComment, () => guardarComentario(id, tipo, nuevoComentario));
        const error = document.getElementById('comment-error');
        error.textContent = mensaje ?? '';
        error.hidden = !mensaje;
        if (mensaje) return;
        // Se cierra antes de repintar, para que el foco vuelva al botón de la línea
        document.getElementById('comment-modal').close();
        cargarDetalleOrden(ORDEN_ACTUAL_ID);
    };

    // DESCUENTO (#251): el mismo diálogo que usa el modal de cobro. Toda la cuenta o un ítem, y canje de Dragomonedas
    const btnDescuento = document.querySelector('.agregar-descuento');
    if (btnDescuento) {
        btnDescuento.onclick = () => {
            if (!ORDEN_ACTUAL_ID) return mostrarNotificacion('Aviso', 'Debes seleccionar una mesa con orden activa.');
            abrirDialogoDescuento({
                ordenId: ORDEN_ACTUAL_ID,
                mesa: document.querySelector('.titulo-mesa').textContent,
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
                mesa: document.querySelector('.titulo-mesa').textContent,
                alCobrar: (mensaje) => {
                    mostrarNotificacion('¡Éxito!', mensaje, false);
                    volverAMesas();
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

    // QUITAR UN ÍTEM O UN DESCUENTO
    const btnConfirmDelete = document.getElementById('btn-confirm-delete');
    if (btnConfirmDelete)
        btnConfirmDelete.onclick = async () => {
            const item = ITEM_PARA_ELIMINAR;
            if (!item) return;
            const url =
                item.tipo === 'descuento'
                    ? `/ordenes/${item.ordenId}/descuento/${item.id}`
                    : `${item.endpoint}/${item.id}`;
            const dialogo = document.getElementById('quitar-modal');
            try {
                const res = await trabajando(btnConfirmDelete, () => authFetch(url, { method: 'DELETE' }));
                dialogo.close();
                if (res.ok) {
                    await verificarOrdenActiva(sessionStorage.getItem('mesaSeleccionada'));
                    // El contador de la entrada no se repinta solo con la orden (#468)
                    if (item.tipo === 'entrada') pintarCatalogo();
                    return;
                }
                // 409: unidades pagadas o ya empezadas, o un descuento que quedaría solo (#44)
                const data = await res.json().catch(() => ({}));
                if (!avisarSiEmpezado(item, data))
                    mostrarNotificacion('Aviso', data.message || 'No se pudo quitar el producto o juego.');
            } catch (error) {
                console.error('Error al eliminar:', error);
                dialogo.close();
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
                volverAMesas();
            } else {
                const data = await res.json().catch(() => ({}));
                mostrarNotificacion('Aviso', data.message || 'No se pudo liberar la mesa.');
            }
        };
    // MOVER LA ORDEN A OTRA MESA (#38): después de moverla, la vista pasa a la mesa nueva
    const btnMover = document.getElementById('btn-mover-orden');
    if (btnMover)
        btnMover.onclick = () =>
            abrirMoverOrden(ORDEN_ACTUAL_ID, sessionStorage.getItem('mesaSeleccionada'), (mesaDestino) =>
                cargarProductosPage(mesaDestino)
            );

    // OVERLAY GLOBAL
    const overlay = document.getElementById('modal-overlay');
    if (overlay) overlay.onclick = cerrarNotificacion;
};
