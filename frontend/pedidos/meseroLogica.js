// Lógica de la pantalla del mesero sin DOM (RF-65): lo que está por entregar, agrupar mesas, avisos de "Listo", líneas
// de la orden, filtros del catálogo y validación del descuento. El dinero lo calcula siempre el servidor; aquí solo se
// muestra.
import { fechaLocalISO, horaLocal, textoCantidad, textoDinero } from '../js/utils.js';
import { leerMotivo, leerValor } from '../js/valorDescuento.js';
import { minutosEspera, moverLineas, nombreMesa, textoMinutos, textoResultado } from './logica.js';

export const ESTADO_MESA = { 0: 'libre', 1: 'ocupada', 3: 'reservada' };
export const TEXTO_MESA = { libre: 'Libre', ocupada: 'Ocupada', reservada: 'Reservada' };
export const ZONAS_PRODUCTO = { COCINA: 'Cocina', CAFETERIA: 'Cafetería' };

export function esMesero(permisos) {
    return ['ordenes.ver', 'ordenes.tomar', 'comandas.ver', 'comandas.entregar'].every((permiso) =>
        permisos.includes(permiso)
    );
}

export function esperaMesero(diaCerrado, fallosDeRed) {
    if (fallosDeRed > 0) return Math.min(30_000, 5000 * 2 ** (fallosDeRed - 1));
    return diaCerrado ? 15_000 : 6000;
}

export function contarPorMesa(comandas) {
    const cuentas = new Map();
    for (const { mesa, pendiente, preparando, listo } of comandas) {
        if (mesa?.id == null) continue;
        const actual = cuentas.get(mesa.id) ?? { pendiente: 0, preparando: 0, listo: 0 };
        actual.pendiente += pendiente;
        actual.preparando += preparando;
        actual.listo += listo;
        cuentas.set(mesa.id, actual);
    }
    return cuentas;
}

// `mesas` de GET /mesas: `orden_abierta` dice si está ocupada y `Reservas` trae solo el nombre del cliente (#403).
export function agruparMesas(pisos, mesas, comandas) {
    const cuentas = contarPorMesa(comandas);
    const vacias = { pendiente: 0, preparando: 0, listo: 0 };
    const armar = (mesa) => {
        const estado = mesa.orden_abierta ? 'ocupada' : (ESTADO_MESA[mesa.estado] ?? 'libre');
        const reserva = estado === 'reservada' ? (mesa.Reservas?.[0] ?? null) : null;
        return { mesa, estado, reserva, ...(cuentas.get(mesa.id) ?? vacias) };
    };
    const activas = mesas.filter((mesa) => mesa.activo !== false);
    const porNumero = (a, b) => a.mesa.numero - b.mesa.numero || a.mesa.id - b.mesa.id;
    const grupos = pisos
        .filter((piso) => piso.activo !== false)
        .sort((a, b) => a.numero - b.numero || a.id - b.id)
        .map((piso) => ({
            piso,
            mesas: activas
                .filter((mesa) => mesa.piso_id === piso.id)
                .map(armar)
                .sort(porNumero)
        }));
    const conPiso = new Set(pisos.map((piso) => piso.id));
    const sueltas = activas
        .filter((mesa) => !conPiso.has(mesa.piso_id))
        .map(armar)
        .sort(porNumero);
    if (sueltas.length) grupos.push({ piso: { id: null, nombre: 'Sin piso' }, mesas: sueltas });
    return grupos.filter(({ mesas: lista }) => lista.length);
}

// Las reservas de hoy, también las atrasadas. Las de mañana en adelante no se muestran: la mesa hoy está libre (#443)
const reservaDeHoy = (reservas, ahora) =>
    (reservas ?? []).find(({ hora }) => fechaLocalISO(hora) <= fechaLocalISO(ahora)) ?? null;

/**
 * Lo que dice la tarjeta de una mesa debajo de su estado (#443). `hablado` es lo mismo para el lector de pantalla.
 * @returns {{ tipo: 'entregar'|'reservada'|'proxima'|'', texto: string, cliente: string, hablado: string }}
 */
export function detalleDeMesa({ mesa, estado, listo, reserva }, ahora = new Date()) {
    const nada = { tipo: '', texto: '', cliente: '', hablado: '' };
    if (listo) {
        const texto = `${listo} por entregar`;
        return { ...nada, tipo: 'entregar', texto, hablado: texto };
    }
    if (estado === 'reservada' && reserva) {
        const texto = horaLocal(reserva.hora);
        const cliente = reserva.cliente || 'Sin nombre';
        return { tipo: 'reservada', texto, cliente, hablado: `${texto} · ${cliente}` };
    }
    const proxima = estado === 'libre' ? reservaDeHoy(mesa.Reservas, ahora) : null;
    if (!proxima) return nada;
    const hora = horaLocal(proxima.hora);
    return { ...nada, tipo: 'proxima', texto: `Reserva ${hora}`, hablado: `reserva a las ${hora}` };
}

// Las partes del aviso de mesa reservada (RF-06), para resaltar quién y a qué hora (#443)
export function partesDeReserva({ hora, cantidad_personas: personas, cliente }) {
    return {
        quien: cliente || 'Un cliente sin nombre registrado',
        hora: horaLocal(hora),
        cuantos: personas ? ` (${personas} ${personas === 1 ? 'persona' : 'personas'})` : ''
    };
}

// Lo que de una orden todavía no está listo, junto por producto: "1 × Sandwich de Pollo" (#443)
function faltaDeOrden(comandas, ordenId) {
    const faltan = new Map();
    for (const { orden_id: suya, producto, pendiente, preparando } of comandas) {
        const unidades = pendiente + preparando;
        if (suya !== ordenId || !unidades) continue;
        faltan.set(producto.nombre, (faltan.get(producto.nombre) ?? 0) + unidades);
    }
    return [...faltan].map(([nombre, cantidad]) => textoCantidad(cantidad, nombre)).join(', ');
}

/**
 * Todo lo que ya se puede llevar, una tarjeta por orden (#405): una mesa que pagó y volvió a abrir tiene dos.
 * Lo más viejo va arriba. El servidor guarda cuándo se pidió cada línea, no cuándo quedó lista: se ordena por el pedido.
 * `mesas` y `pisos` son opcionales: con ellos cada tarjeta dice en qué piso está, si hay más de uno.
 */
export function porEntregar(comandas, mesas = [], pisos = []) {
    const pisoDe = new Map(mesas.map((mesa) => [mesa.id, mesa.piso_id]));
    const nombreDePiso = new Map(pisos.length > 1 ? pisos.map(({ id, nombre }) => [id, nombre]) : []);
    const tarjetas = new Map();
    const listas = comandas.filter(({ listo }) => listo > 0);
    for (const linea of listas.sort((a, b) => new Date(a.pedido_en) - new Date(b.pedido_en) || a.id - b.id)) {
        if (!tarjetas.has(linea.orden_id)) {
            tarjetas.set(linea.orden_id, {
                ordenId: linea.orden_id,
                mesa: linea.mesa,
                piso: nombreDePiso.get(pisoDe.get(linea.mesa?.id)) ?? '',
                desde: linea.pedido_en,
                pagada: linea.orden_pagada,
                lineas: [],
                falta: faltaDeOrden(comandas, linea.orden_id)
            });
        }
        tarjetas.get(linea.orden_id).lineas.push(linea);
    }
    return [...tarjetas.values()];
}

export function textoEspera(desde, ahora = Date.now()) {
    const minutos = minutosEspera(desde, ahora);
    if (!minutos) return 'recién pedido';
    return `pedido hace ${textoMinutos(minutos)}`;
}

// ---- Entregar varias líneas (#405) --------------------------------------------------------

/**
 * Entrega varias líneas, o lo deshace, con `moverLineas`: una petición por línea y en fila. Si otra persona se adelantó
 * y esas unidades ya figuran entregadas, no es un error.
 *
 * @param {{ id: number, nombre: string, cantidad: number, entregado: number }[]} lineas
 */
export function entregarLineas(lineas, entregarUna, { deshacer = false, seguir } = {}) {
    return moverLineas(lineas, entregarUna, {
        seguir,
        seAdelantaron: ({ entregado, cantidad }, ahora) => !deshacer && ahora.entregado >= entregado + cantidad
    });
}

const TEXTOS_ENTREGA = {
    fallo: 'No se entregó',
    adelantadas: 'Otra persona ya entregó',
    resto: 'Lo demás quedó entregado.'
};
const TEXTOS_DESHACER = { ...TEXTOS_ENTREGA, fallo: 'No se pudo deshacer', resto: 'Lo demás quedó como antes.' };

export const textoEntrega = (titulo, resultado, deshacer = false) =>
    textoResultado(titulo, resultado, deshacer ? TEXTOS_DESHACER : TEXTOS_ENTREGA);

export const listosPorComanda = (comandas) => new Map(comandas.map(({ id, listo }) => [id, listo]));

// Avisos de la consulta nueva contra la anterior: una línea con más unidades listas que antes.
// Sin consulta anterior no hay nada que comparar (la primera carga no avisa).
export function avisosListos(anteriores, comandas) {
    if (!anteriores) return [];
    const nuevos = [];
    for (const comanda of comandas) {
        const antes = anteriores.get(comanda.id) ?? 0;
        if (comanda.listo > antes) {
            nuevos.push({
                mesa: nombreMesa(comanda.mesa),
                producto: comanda.producto.nombre,
                cantidad: comanda.listo - antes
            });
        }
    }
    return nuevos;
}

export const textoAvisoListos = (avisos) =>
    avisos
        .map(
            ({ mesa, producto, cantidad }) =>
                `${mesa}: ${cantidad} × ${producto} ${cantidad === 1 ? 'listo' : 'listos'}`
        )
        .join(' · ');

// En el orden en que se pidieron: la API no promete ninguno, y una lista que salta al entregar hace tocar otra línea.
export function lineasDeOrden(items) {
    return [...items]
        .sort((a, b) => a.id - b.id)
        .map((item) => ({
            id: item.id,
            nombre: item.Producto?.nombre ?? 'Producto',
            zona: item.Producto?.zona ?? '',
            comentario: item.comentario || '',
            cantidad: item.cantidad,
            pendiente: item.cantidad_recibido,
            preparando: item.cantidad_preparando,
            listo: item.cantidad_terminado,
            entregado: item.cantidad_enviado,
            // Unidades que cocina ya empezó (preparando, listas o entregadas): ya no se pueden quitar.
            empezadas: item.cantidad_preparando + item.cantidad_terminado + item.cantidad_enviado
        }));
}

export const MAX_CANTIDAD_LINEA = 50;

// RF-65, #211: se puede cambiar o quitar lo que sigue Pendiente. El servidor decide de verdad
// (409 ITEM_EN_PREPARACION, ITEM_PAGADO, ORDEN_CON_DESCUENTOS); aquí solo se evita ofrecer lo que seguro fallaría.
export function edicionDeLinea({ cantidad, empezadas }) {
    return {
        minimo: Math.max(1, empezadas),
        maximo: Math.max(MAX_CANTIDAD_LINEA, cantidad),
        puedeQuitar: empezadas === 0
    };
}

// El área que prepara el producto: un cappuccino ya empezado lo tiene cafetería, no cocina (#443)
export function textoEdicion({ cantidad, empezadas, zona }) {
    const area = ZONAS_PRODUCTO[String(zona).toUpperCase()] ?? ZONAS_PRODUCTO.COCINA;
    if (!empezadas) return `Pendiente: ${area.toLowerCase()} todavía no empezó.`;
    if (empezadas < cantidad) {
        return `${area} ya empezó ${empezadas} de ${cantidad}: puedes bajar hasta ${empezadas}, pero no quitarlo.`;
    }
    return `${area} ya lo empezó: no se puede bajar ni quitar. Sí puedes pedir más.`;
}

// Las unidades de una línea en cada estado, para su ventana: "2 listos para entregar"
const UNIDADES_POR_ESTADO = {
    listo: ['listo para entregar', 'listos para entregar'],
    preparando: ['en preparación', 'en preparación'],
    pendiente: ['pendiente', 'pendientes'],
    entregado: ['entregado', 'entregados']
};

export const unidadesPorEstado = (linea) =>
    Object.entries(UNIDADES_POR_ESTADO)
        .filter(([clave]) => linea[clave] > 0)
        .map(([clave, [una, varias]]) => ({ clave, texto: `${linea[clave]} ${linea[clave] === 1 ? una : varias}` }));

const ESTADOS_DE_LINEA = {
    listo: 'Listo para entregar',
    preparando: 'En preparación',
    pendiente: 'Pendiente',
    entregado: 'Entregado'
};

// Una línea puede tener unidades en varios estados. Se muestra uno solo, el que más le importa al mesero ahora, y
// cuántas unidades son si no son todas; el detalle está al tocar la línea.
export function estadoDeLinea(linea) {
    const clave = Object.keys(ESTADOS_DE_LINEA).find((estado) => linea[estado] > 0) ?? 'pendiente';
    const parte = linea[clave] < linea.cantidad ? `${linea[clave]} de ${linea.cantidad} · ` : '';
    return { clave, texto: parte + ESTADOS_DE_LINEA[clave] };
}

// ---- Catálogo ------------------------------------------------------------------------------

const normalizar = (texto) =>
    String(texto ?? '')
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .trim();

const deZona = (productos, zona) => productos.filter((producto) => String(producto.zona).toUpperCase() === zona);

// Solo las categorías que tienen algo para vender en esa zona
export function categoriasDeZona(productos, zona) {
    const categorias = new Map();
    for (const { Categoria: suyas = [] } of deZona(productos, zona)) {
        for (const { id, nombre } of suyas) categorias.set(id, { id, nombre });
    }
    return [...categorias.values()].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'));
}

// Con texto se busca en todo el menú: quien escribe "café" no tiene por qué saber en qué zona o categoría está.
export function filtrarProductos(productos, { zona, categoriaId = null, busqueda = '' }) {
    const texto = normalizar(busqueda);
    if (texto) return productos.filter(({ nombre }) => normalizar(nombre).includes(texto));
    return deZona(productos, zona).filter(
        ({ Categoria: suyas = [] }) => categoriaId === null || suyas.some(({ id }) => id === categoriaId)
    );
}

// Importe del carrito para leérselo al cliente. Es una referencia con los precios del catálogo: lo que se cobra es el
// precio que guarda el servidor al recibir el pedido. null si falta el precio de alguna línea. Se suma en centavos.
export function importeDelCarrito(carrito, productos) {
    const precios = new Map(productos.map(({ id, precio }) => [id, Math.round(Number(precio) * 100)]));
    let centavos = 0;
    for (const { producto_id: id, cantidad } of carrito.lineas) {
        if (!precios.has(id)) return null;
        centavos += precios.get(id) * cantidad;
    }
    return centavos / 100;
}

export const bs = textoDinero;

// Lo que se dice cuando el pedido se rechaza por un producto (#556): el servidor solo manda su número de línea.
// '' si el rechazo es por otra cosa.
export function avisoDeProducto({ estado, codigo, linea }, lineas) {
    const nombre = lineas[linea]?.nombre ?? 'Un producto';
    if (estado === 404 && codigo === 'PRODUCTO_NO_EXISTE')
        return `${nombre} ya no está en el catálogo. Quítalo del pedido.`;
    if (estado === 409 && codigo === 'PRODUCTO_DESACTIVADO') return `${nombre} ya no se vende. Quítalo del pedido.`;
    if (estado === 409 && codigo === 'PRODUCTO_AGOTADO') return `${nombre} se agotó. Quítalo del pedido.`;
    return '';
}

export const textoUnidades = (cantidad) => (cantidad === 1 ? '1 unidad' : `${cantidad} unidades`);

// Lo que se dice al descartar el pedido que quedó de otra orden de la mesa (#568). Si no se sabe si llegó, se pide
// revisarlo: reenviarlo lo pondría en la cuenta de los clientes nuevos.
export function textoDescarte(mesa, { cantidad, enDuda }) {
    const cuantas = textoUnidades(cantidad);
    if (!enDuda) return `${mesa}: se borró ${cuantas} sin enviar, que era de la cuenta anterior.`;
    return `${mesa}: no sabemos si llegó el último pedido de la cuenta anterior (${cuantas}). Revísalo en la caja: no se volvió a enviar.`;
}

// ---- La cuenta de la mesa (#443) -----------------------------------------------------------
// Todos los montos salen de GET /ordenes/:id/cuenta. El total, el subtotal y lo que descontó cada descuento llegan ya
// calculados; el precio de una línea es el precio guardado en ella por su cantidad, en centavos.

export const precioDeLinea = ({ precio_unitario: precio, cantidad }) =>
    textoDinero((Math.round(Number(precio) * 100) * cantidad) / 100);

function textoDeDescuento(cuenta, { tipo, valor, item }) {
    const texto = tipo === 'PORCENTAJE' ? `Descuento ${valor} %` : 'Descuento';
    if (!item) return texto;
    const lineas = item.tipo === 'producto' ? cuenta.productos : cuenta.juegos;
    const suya = lineas.find(({ id }) => id === item.id);
    return suya ? `${texto} · ${suya.nombre}` : texto;
}

// La cuenta leída como una resta. Sin descuentos no hay subtotal: diría lo mismo que el total.
export function restaDeCuenta(cuenta) {
    const descuentos = (cuenta.lista_descuentos ?? []).map((descuento) => ({
        texto: textoDeDescuento(cuenta, descuento),
        monto: `− ${textoDinero(descuento.descontado)}`
    }));
    return {
        subtotal: descuentos.length ? textoDinero(cuenta.subtotal) : null,
        descuentos,
        total: textoDinero(cuenta.total)
    };
}

// ---- Descuento (#437) ------------------------------------------------------------------------
// Solo a toda la cuenta y sin Dragomonedas. Las reglas de lo escrito son las de la caja (js/valorDescuento.js).
/**
 * El cuerpo de POST /ordenes/:id/descuento.
 * @param {string} p.clave  UUID de esta apertura de la ventana: con ella, un reintento no descuenta dos veces
 */
export const datosDeDescuento = ({ tipo, valor, motivo, clave }) => ({
    ...leerValor(tipo, valor),
    comentario: leerMotivo(motivo),
    clave
});
