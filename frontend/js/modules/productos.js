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
import { abrirConfirmandoReserva, textoReserva } from '../reservaMesa.js';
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

// #564: lo que se sabe de la mesa que se está atendiendo. Cada vez que se entra a una mesa empieza una visita nueva, y
// cada acción se queda con la suya desde el toque: si la respuesta llega cuando ya se pasó a otra mesa, se anota en la
// visita vieja y no toca la orden ni la pantalla de la nueva. Antes la orden era una variable compartida, y con la red
// lenta la mesa 2 quedaba con la orden de la mesa 1.
const nuevaVisita = (mesaId) => ({
    mesaId: Number(mesaId),
    nombre: 'la otra mesa', // "Mesa 1", cuando responde GET /mesas
    ordenId: null,
    // La orden abierta (con su modo de cobro de juegos), sus líneas de juegos y sus descuentos. Salen de la API: deciden
    // qué ofrece la sección de juegos (#233) y el aviso antes de sumar personas a una entrada con descuento (#263)
    orden: null,
    lineasJuegos: [],
    descuentos: [],
    // Promesa de la apertura en curso: mientras se abre la orden, los demás clics esperan a la misma petición en lugar
    // de mandar otro POST /ordenes (#45)
    apertura: null,
    // #282: clave de la apertura. Se reusa si el POST /ordenes falla sin respuesta: si el primero sí abrió la orden, el
    // servidor la devuelve (repetido) en lugar de "mesa ocupada"
    clave: generarClave()
});
let VISITA = nuevaVisita(null);
// Cuenta las pantallas de orden pedidas: si se eligen dos mesas seguidas, solo se pinta la última
let PEDIDO_PAGINA = 0;
let ITEM_PARA_COMENTAR = null;
let ITEM_PARA_ELIMINAR = null;
// Cuenta las veces que se lee la orden: solo se usa la respuesta más nueva
let PEDIDO_ORDEN = 0;
// El menú (#432): la pestaña abierta, los dos catálogos ya pedidos (null mientras llegan) y el modo de cobro.
// Se piden al entrar y al cambiar de pestaña, para que un agotado reciente no quede a la vista
let PESTANA_ACTUAL = 'comida';
let CATALOGO = null;
let MODO_MENU = null;
let PEDIDO_CATALOGO = 0;

export const cargarProductosPage = async (mesaId) => {
    const cuerpo = document.getElementById('cuerpo');
    const pedido = ++PEDIDO_PAGINA;

    try {
        const response = await fetch('../html/productos.html');
        const html = await response.text();
        if (pedido !== PEDIDO_PAGINA) return;
        cuerpo.innerHTML = html;
        document.body.dataset.vista = 'productos';

        sessionStorage.setItem('mesaSeleccionada', mesaId);

        const visita = nuevaVisita(mesaId);
        VISITA = visita;
        // El menú que pidió la mesa anterior tampoco se pinta aquí
        PEDIDO_CATALOGO++;
        CATALOGO = null;

        pintarTitulo(visita);
        await actualizarOrden(visita);
        if (!enPantalla(visita)) return;
        inicializarEventosProductos();
        cargarProductos('comida');
    } catch (err) {
        console.error('Error cargando productos.html:', err);
    }
};

// La pantalla sigue siendo la de esa visita (no se pasó a otra mesa ni a otra sección)
const enPantalla = (visita) => VISITA === visita && Boolean(document.getElementById('mesa-productos'));

// Si la respuesta llegó cuando ya se está en otra parte, el aviso dice de qué mesa es
const avisar = (visita, mensaje) =>
    mostrarNotificacion(enPantalla(visita) ? 'Aviso' : `Aviso de ${visita.nombre}`, mensaje);

// "Mesa 1" (#521). Las ventanas de la orden leen de aquí cómo se llama la mesa
const pintarTitulo = async (visita) => {
    const titulo = document.querySelector('.titulo-mesa');
    if (!titulo) return;
    try {
        const res = await authFetch('/mesas');
        if (!res?.ok) return;
        const mesa = (await res.json()).find((m) => m.id === visita.mesaId);
        if (!mesa) return;
        visita.nombre = textoMesa(mesa);
        if (VISITA === visita) titulo.textContent = visita.nombre;
    } catch (error) {
        console.error('Error leyendo la mesa:', error);
    }
};

// La orden abierta de una mesa, null si no tiene o undefined si no se pudo leer
const leerOrdenAbierta = async (mesaId) => {
    const res = await authFetch(`/ordenes?mesa_id=${mesaId}&finalizado=false`);
    if (!res?.ok) return undefined;
    return (await res.json())[0] ?? null;
};

// Lee y pinta la orden de la mesa en pantalla. Devuelve false si no se pudo leer
const verificarOrdenActiva = async () => {
    const visita = VISITA;
    const pedido = ++PEDIDO_ORDEN;
    try {
        const orden = await leerOrdenAbierta(visita.mesaId);
        // Llegó tarde: ya se pasó a otra mesa o se volvió a leer
        if (pedido !== PEDIDO_ORDEN) return true;
        if (orden === undefined) return false;
        if (!orden) {
            mostrarSinOrden();
            return true;
        }
        visita.ordenId = orden.id;
        visita.orden = orden;
        // La mesa ya está abierta: la próxima apertura es de otra orden y lleva otra clave, aunque la respuesta de esta
        // se haya perdido
        visita.clave = null;
        activarAcciones(true);
        return await cargarDetalleOrden();
    } catch (error) {
        console.error(error);
        return pedido !== PEDIDO_ORDEN;
    }
};

// Después de cambiar la orden de una visita: se vuelve a leer solo si la pantalla sigue en esa mesa. Se compara la mesa
// y no la visita, porque se pudo salir y volver a entrar mientras el cambio se guardaba.
// Si no se pudo leer, se avisa: la orden que se ve puede ser la de antes, y parecería que el cambio no se guardó (#572).
// `motivo` es el aviso que ya se mostró, para no taparlo
const actualizarOrden = async (visita, { conMenu = false, motivo = '' } = {}) => {
    const actual = VISITA;
    if (actual.mesaId !== visita.mesaId) return;
    const leida = await verificarOrdenActiva();
    if (VISITA !== actual) return;
    if (leida) {
        if (conMenu) pintarCatalogo();
    } else if (enPantalla(actual)) avisar(actual, `${motivo} ${ORDEN_SIN_LEER}`.trim());
};

const ORDEN_SIN_LEER =
    'La orden en pantalla puede no estar al día. Cuando vuelva la conexión, entra de nuevo a la mesa y revísala.';

// #572: se cortó la red y no se sabe si el servidor guardó el cambio. Si no se dijera nada, la persona lo repetiría y
// se podría cobrar dos veces. Se avisa enseguida, y la orden se vuelve a leer para que se vea qué quedó guardado
const avisarSinConfirmar = (visita, cambio, { conMenu = false } = {}) => {
    const motivo = `No se pudo confirmar ${cambio}.`;
    avisar(visita, `${motivo} Revisa la orden antes de volver a intentarlo.`);
    return actualizarOrden(visita, { conMenu, motivo });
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
    if (VISITA.orden) return VISITA.orden;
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
    PEDIDO_ORDEN++;
    Object.assign(VISITA, { ordenId: null, orden: null, lineasJuegos: [], descuentos: [] });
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
    if (!VISITA.orden) {
        franja.hidden = true;
        return;
    }
    document.getElementById('modo-orden-texto').textContent = textoModo(VISITA.orden);
    const opcion = opcionCambioModo(VISITA.orden, VISITA.lineasJuegos);
    boton.hidden = !opcion;
    boton.textContent = opcion ? opcion.texto : '';
    boton.dataset.modo = opcion ? opcion.modo : '';
    franja.hidden = false;
};

// PUT /ordenes/:id/modo-juegos. Los 409 (ORDEN_CON_JUEGOS, DIA_CERRADO…) se muestran con su mensaje
const cambiarModoOrden = async (modo) => {
    const visita = VISITA;
    if (!visita.ordenId || !modo) return;
    try {
        const res = await authFetch(`/ordenes/${visita.ordenId}/modo-juegos`, {
            method: 'PUT',
            body: JSON.stringify({ modo })
        });
        if (!res) return;
        if (!res.ok) {
            const datos = await res.json().catch(() => ({}));
            avisar(visita, mensajeDeError(datos, 'No se pudo cambiar el modo de la orden.'));
            return;
        }
        await actualizarOrden(visita, { conMenu: true });
    } catch (error) {
        console.error('Error cambiando el modo de cobro:', error);
        await avisarSinConfirmar(visita, 'si cambió la forma de cobrar los juegos', { conMenu: true });
    }
};

// La única tarjeta de la sección de juegos en modo entrada: contador de personas y "Guardar".
// El total de personas lo manda el POS y el precio y los montos, la API (RF-70).
const renderizarEntrada = (contenedor, precioEntrada) => {
    contenedor.innerHTML = '';
    let personas = personasCargadas(VISITA.lineasJuegos);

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
        btnGuardar.disabled = personas === personasCargadas(VISITA.lineasJuegos);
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
    const visita = VISITA;
    // #263: con un descuento propio en la entrada, sumar personas se frena antes de mandarlo (el servidor
    // respondería 409 ITEM_CON_DESCUENTO con el mismo aviso)
    const aviso = avisoAlSumarPersonas(visita.lineasJuegos, visita.descuentos, personas);
    if (aviso) {
        avisar(visita, aviso);
        return false;
    }
    try {
        if (!visita.ordenId) {
            const apertura = await abrirOrdenUnaVez(visita, { personas });
            if (apertura === CON_ITEM) {
                await actualizarOrden(visita, { conMenu: true });
                return true;
            }
            if (apertura !== YA_ABIERTA) return false;
        }
        const res = await authFetch(`/ordenes/${visita.ordenId}/entrada`, {
            method: 'PUT',
            body: JSON.stringify({ personas })
        });
        if (!res) return false;
        if (!res.ok) {
            // 409: ITEM_PAGADO, ITEM_CON_DESCUENTO (#248, #263), ORDEN_POR_TAMANO, DIA_CERRADO, ORDEN_CON_DESCUENTOS…
            const datos = await res.json().catch(() => ({}));
            avisar(visita, mensajeDeError(datos, 'No se pudo guardar la entrada.'));
            return false;
        }
        await actualizarOrden(visita, { conMenu: true });
        return true;
    } catch (error) {
        console.error('Error guardando la entrada:', error);
        await avisarSinConfirmar(visita, 'si se guardó la entrada', { conMenu: true });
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
    const modo = VISITA.orden ?? MODO_MENU;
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

const preguntarPorLaReserva = async (visita, reserva) => {
    // Ya se está en otra mesa: la pregunta saldría con el nombre de esa. No se abre nada y se dice por qué
    if (!enPantalla(visita)) {
        avisar(visita, `${textoReserva(reserva)} No se agregó nada: vuelve a esa mesa si llegó ese cliente.`);
        return false;
    }
    return preguntarReserva(reserva, {
        mesa: document.querySelector('.titulo-mesa').textContent,
        alElegirOtra: volverAMesas
    });
};

// Cómo terminó de abrirse la mesa (#549)
const CON_ITEM = 'CON_ITEM'; // se abrió y el primer ítem ya quedó guardado
const YA_ABIERTA = 'YA_ABIERTA'; // la orden existe, pero este ítem todavía hay que agregarlo
const RECHAZADA = 'RECHAZADA'; // el servidor dijo que no y no guardó nada; el motivo ya está en pantalla
const CANCELADA = 'CANCELADA'; // la mesa está reservada y el personal eligió otra (#49)

// El menú se cargó con otra forma de cobrar los juegos: hay que pedirlo de nuevo
const CAMBIO_EL_MODO = ['ORDEN_EN_MODO_ENTRADA', 'ORDEN_POR_TAMANO'];

// POST /ordenes con lo primero que se pide (#549): el servidor guarda los dos o ninguno. Antes iban en dos
// peticiones y, si el producto se rechazaba, la mesa quedaba abierta con una orden vacía.
const abrirOrden = async (visita, primerItem) => {
    const clave = (visita.clave ??= generarClave());
    const respuesta = await abrirConfirmandoReserva(
        async (reservaId) => {
            const res = await authFetch('/ordenes', {
                method: 'POST',
                body: JSON.stringify({
                    mesa_id: visita.mesaId,
                    clave,
                    primer_item: primerItem,
                    ...(reservaId ? { reserva_id: reservaId } : {})
                })
            });
            return { ok: res.ok, datos: await res.json().catch(() => ({})) };
        },
        (reserva) => preguntarPorLaReserva(visita, reserva)
    );
    if (!respuesta) return CANCELADA;

    const { ok, datos } = respuesta;
    if (ok) {
        visita.ordenId = datos.orden.id;
        visita.clave = null; // abierta: la próxima apertura (otra orden) lleva otra clave
        return CON_ITEM;
    }
    if (datos.codigo === 'CLAVE_USADA') {
        // Un toque anterior sí abrió la mesa con otro producto, pero su respuesta se perdió: se sigue en esa orden
        visita.clave = null;
        const orden = await leerOrdenAbierta(visita.mesaId);
        if (orden) {
            visita.ordenId = orden.id;
            await actualizarOrden(visita);
            return YA_ABIERTA;
        }
    }
    avisar(visita, mensajeDeError(datos, 'No se pudo abrir la mesa.'));
    if (enPantalla(visita) && CAMBIO_EL_MODO.includes(datos.codigo)) cargarProductos(PESTANA_ACTUAL);
    return RECHAZADA;
};

// Abre la orden una sola vez aunque haya varios toques seguidos (#45): los demás esperan al primero. Si al primero
// le rechazaron su ítem, la mesa sigue libre y el siguiente la abre con el suyo.
const abrirOrdenUnaVez = async (visita, primerItem) => {
    while (visita.apertura) {
        if ((await visita.apertura) === CANCELADA) return CANCELADA;
    }
    if (visita.ordenId) return YA_ABIERTA;
    visita.apertura = abrirOrden(visita, primerItem).finally(() => {
        visita.apertura = null;
    });
    return visita.apertura;
};

const agregarItemAOrden = async (item, esJuego) => {
    const visita = VISITA;
    const pedido = { [esJuego ? 'juego_id' : 'producto_id']: item.id, cantidad: 1, comentario: '' };
    try {
        if (!visita.ordenId) {
            const apertura = await abrirOrdenUnaVez(visita, pedido);
            if (apertura === CON_ITEM) actualizarOrden(visita);
            if (apertura !== YA_ABIERTA) return;
        }

        const res = await authFetch(esJuego ? '/ordenes-juegos' : '/ordenes-productos', {
            method: 'POST',
            body: JSON.stringify({ orden_id: visita.ordenId, ...pedido })
        });
        let motivo = '';
        if (!res.ok) {
            // El servidor dice por qué: sin tamaño, agotado, orden ya cobrada, día cerrado… (#549)
            const datos = await res.json().catch(() => ({}));
            motivo = mensajeDeError(datos, 'No se pudo agregar el producto.');
            avisar(visita, motivo);
        }
        // También si falló: la orden pudo cambiar desde otro equipo
        actualizarOrden(visita, { motivo });
    } catch (error) {
        console.error('Error agregando item:', error);
        avisarSinConfirmar(visita, `si se agregó «${item.nombre}»`);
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
// seguidos no duplican las líneas. Devuelve false si no se pudo leer completa
const cargarDetalleOrden = async () => {
    const visita = VISITA;
    const ordenId = visita.ordenId;
    const contenedor = document.getElementById('mesa-productos');
    if (!contenedor) return true;
    const pedido = ++PEDIDO_ORDEN;
    const panel = contenedor.closest('.cuerpo-productos');

    const template = document.getElementById('template-item-orden');

    try {
        // Los descuentos y los totales salen de la cuenta de la API (#251): ningún total se calcula en el navegador.
        const [resProd, resJuegos, resCuenta] = await Promise.all([
            authFetch(`/ordenes-productos?orden_id=${ordenId}`),
            authFetch(`/ordenes-juegos?orden_id=${ordenId}`),
            authFetch(`/ordenes/${ordenId}/cuenta`)
        ]);
        if (pedido !== PEDIDO_ORDEN) return true;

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
            visita.lineasJuegos = juegos;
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
        if (pedido !== PEDIDO_ORDEN) return true;
        visita.descuentos = cuenta?.lista_descuentos ?? [];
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
        return resProd.ok && resJuegos.ok && resCuenta.ok;
    } catch (error) {
        console.error('Error cargando detalle:', error);
        return pedido !== PEDIDO_ORDEN;
    }
};

const prepararEliminacionDescuento = (ordenId, descuentoId, nombreDescuento) => {
    ITEM_PARA_ELIMINAR = {
        id: descuentoId,
        ordenId: ordenId,
        nombre: nombreDescuento,
        tipo: 'descuento',
        monedas: VISITA.descuentos.find((d) => d.id === descuentoId)?.canje?.monedas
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
// Devuelve false si el error es otro o si ya se está en otra pantalla: ahí basta el mensaje del servidor.
const avisarSiEmpezado = (visita, item, datos) => {
    if (!enPantalla(visita) || datos.codigo !== ITEM_EN_PREPARACION) return false;
    const { titulo, hecho, salida } = textoNoSePuedeQuitar(item, datos.empezadas);
    document.getElementById('empezado-titulo').textContent = titulo;
    document.getElementById('empezado-hecho').textContent = hecho;
    document.getElementById('empezado-salida').textContent = salida;
    document.getElementById('empezado-modal').showModal();
    return true;
};

const gestionarCantidad = async (item, cambio) => {
    if (item.tipo === 'entrada') return cambiarEntrada(item, cambio);
    const visita = VISITA;
    try {
        const nuevaCantidad = item.cantidad + cambio;
        const endpoint = item.tipo === 'producto' ? '/ordenes-productos' : '/ordenes-juegos';

        if (nuevaCantidad > 0) {
            const res = await authFetch(`${endpoint}/${item.id}`, {
                method: 'PUT',
                body: JSON.stringify({ cantidad: nuevaCantidad })
            });
            if (res.ok) actualizarOrden(visita);
            else {
                // 409: ITEM_PAGADO, ITEM_CON_DESCUENTO (#248), unidades ya empezadas…
                const datos = await res.json().catch(() => ({}));
                if (!avisarSiEmpezado(visita, item, datos))
                    avisar(visita, datos.message || 'No se pudo cambiar la cantidad.');
            }
        } else {
            ITEM_PARA_ELIMINAR = { ...item, endpoint };
            abrirModalEliminar();
        }
    } catch (error) {
        console.error('Error gestionando cantidad:', error);
        avisarSinConfirmar(visita, `si cambió la cantidad de «${item.nombre}»`);
    }
};

// La nota de la mesa: se guarda con su botón, con la × y con Escape. Si no se pudo, la ventana lo dice y no se cierra
const initNotepadLogic = () => {
    const visita = VISITA;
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
        if (textarea.value === (visita.orden?.notas || '')) return dialogo.close();
        guardando = true;
        error.hidden = true;
        const notas = textarea.value;
        let mensaje = null;
        try {
            const res = await trabajando(guardar, () =>
                authFetch(`/ordenes/${visita.ordenId}`, { method: 'PUT', body: JSON.stringify({ notas }) })
            );
            if (!res.ok) mensaje = (await res.json().catch(() => ({}))).message || 'No se pudo guardar la nota.';
        } catch (fallo) {
            console.error('Error guardando la nota de la mesa:', fallo);
            mensaje = 'No se pudo guardar la nota. Revisa la conexión.';
        }
        guardando = false;
        if (!mensaje) {
            if (visita.orden) visita.orden.notas = notas;
            dialogo.close();
            return;
        }
        error.textContent = mensaje;
        error.hidden = false;
        // ⚠ No estaba dibujado: sin esta salida, un fallo que se repite dejaría la ventana trabada
        descartar.hidden = false;
    };

    boton.onclick = () => {
        textarea.value = visita.orden?.notas || '';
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
    // Estos botones son los de esta visita: la próxima mesa carga los suyos
    const visita = VISITA;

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
        if (!enPantalla(visita)) {
            if (mensaje) avisar(visita, mensaje);
            else actualizarOrden(visita);
            return;
        }
        const error = document.getElementById('comment-error');
        error.textContent = mensaje ?? '';
        error.hidden = !mensaje;
        if (mensaje) return;
        // Se cierra antes de repintar, para que el foco vuelva al botón de la línea
        document.getElementById('comment-modal').close();
        cargarDetalleOrden();
    };

    // DESCUENTO (#251): el mismo diálogo que usa el modal de cobro. Toda la cuenta o un ítem, y canje de Dragomonedas
    const btnDescuento = document.querySelector('.agregar-descuento');
    if (btnDescuento) {
        btnDescuento.onclick = () => {
            if (!visita.ordenId) return mostrarNotificacion('Aviso', 'Debes seleccionar una mesa con orden activa.');
            abrirDialogoDescuento({
                ordenId: visita.ordenId,
                mesa: document.querySelector('.titulo-mesa').textContent,
                alAplicar: () => actualizarOrden(visita)
            });
        };
    }

    // COBRAR (#36): cuenta por persona, por ítems o por monto. El total sale de la API (P10)
    const btnCobrar = document.querySelector('.cobrar');
    if (btnCobrar) {
        btnCobrar.onclick = () => {
            if (!visita.ordenId) return mostrarNotificacion('Aviso', 'No hay orden activa para cobrar.');
            abrirModalCobro(visita.ordenId, {
                mesa: document.querySelector('.titulo-mesa').textContent,
                alCobrar: (mensaje) => {
                    mostrarNotificacion('¡Éxito!', mensaje, false);
                    if (enPantalla(visita)) volverAMesas();
                },
                alCambiar: () => actualizarOrden(visita)
            });
        };
    }

    // IMPRESIÓN
    const btnImprimir = document.querySelector('.imprimir');
    if (btnImprimir) {
        btnImprimir.onclick = () => {
            if (!visita.ordenId) return mostrarNotificacion('Aviso', 'No hay productos para imprimir.');
            cargarImpresionPage(visita.ordenId, visita.mesaId);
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
                    // El contador de la entrada no se repinta solo con la orden (#468)
                    await actualizarOrden(visita, { conMenu: item.tipo === 'entrada' });
                    return;
                }
                // 409: unidades pagadas o ya empezadas, o un descuento que quedaría solo (#44)
                const data = await res.json().catch(() => ({}));
                if (!avisarSiEmpezado(visita, item, data))
                    avisar(visita, data.message || 'No se pudo quitar el producto o juego.');
            } catch (error) {
                console.error('Error al eliminar:', error);
                dialogo.close();
                await avisarSinConfirmar(visita, `si se quitó «${item.nombre}»`, { conMenu: item.tipo === 'entrada' });
            }
        };
    // LIBERAR MESA (#44): borra la orden vacía. El servidor la rechaza (409) si tiene cobros o algo
    // que cocina ya empezó
    const btnLiberar = document.getElementById('btn-liberar-mesa');
    if (btnLiberar)
        btnLiberar.onclick = async () => {
            if (!visita.ordenId) return;
            try {
                const res = await trabajando(btnLiberar, () =>
                    authFetch(`/ordenes/${visita.ordenId}`, { method: 'DELETE' })
                );
                if (!res) return;
                if (res.ok) {
                    visita.ordenId = null;
                    if (enPantalla(visita)) volverAMesas();
                } else {
                    const data = await res.json().catch(() => ({}));
                    avisar(visita, data.message || 'No se pudo liberar la mesa.');
                }
            } catch (error) {
                console.error('Error liberando la mesa:', error);
                await avisarSinConfirmar(visita, 'si la mesa quedó libre');
            }
        };
    // MOVER LA ORDEN A OTRA MESA (#38): después de moverla, la vista pasa a la mesa nueva
    const btnMover = document.getElementById('btn-mover-orden');
    if (btnMover)
        btnMover.onclick = () =>
            abrirMoverOrden(visita.ordenId, visita.mesaId, (mesaDestino) => {
                if (enPantalla(visita)) cargarProductosPage(mesaDestino);
            });

    // OVERLAY GLOBAL
    const overlay = document.getElementById('modal-overlay');
    if (overlay) overlay.onclick = cerrarNotificacion;
};
