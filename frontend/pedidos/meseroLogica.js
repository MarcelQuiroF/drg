// Lógica de la pantalla del mesero sin DOM (RF-65): lo que está por entregar, agrupar mesas, avisos de "Listo", líneas
// de la orden, filtros del catálogo y validación del descuento. El dinero lo calcula siempre el servidor; aquí solo se
// muestra.
import { minutosEspera } from './logica.js';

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

export const nombreMesa = (mesa) => mesa?.nombre || (mesa?.numero != null ? `Mesa ${mesa.numero}` : 'Sin mesa');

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
                lineas: []
            });
        }
        tarjetas.get(linea.orden_id).lineas.push(linea);
    }
    return [...tarjetas.values()];
}

export function textoEspera(desde, ahora = Date.now()) {
    const minutos = minutosEspera(desde, ahora);
    if (!minutos) return 'recién pedido';
    if (minutos < 60) return `pedido hace ${minutos} min`;
    return `pedido hace ${Math.floor(minutos / 60)} h ${String(minutos % 60).padStart(2, '0')} min`;
}

// ---- Entregar varias líneas (#405) --------------------------------------------------------

// Con estos errores no tiene sentido seguir con las demás líneas: todas fallarían igual.
const cortaLaEntrega = ({ sinConexion, estado, codigo }) =>
    Boolean(sinConexion) || estado === 401 || codigo === 'DIA_CERRADO';

/**
 * Marca varias líneas, una petición por línea: el servidor confirma cada una por separado, así que si una falla las
 * demás quedan entregadas. Van en fila y no a la vez porque el servidor bloquea la orden en cada una: a la vez solo
 * esperarían turno ocupando conexiones, y al cortarse la señal no se sabría de ninguna.
 *
 * Cada petición lleva la cantidad que se veía en pantalla. Si otra persona se adelantó, el servidor no mueve nada y
 * responde 409 COMANDA_CAMBIO con los contadores de ahora: si esas unidades ya figuran entregadas, no es un error.
 *
 * @param {{ id: number, nombre: string, cantidad: number, entregado: number }[]} lineas
 * @param {(linea: object) => Promise<{ comanda: object }>} entregarUna
 * @param {{ deshacer?: boolean, seguir?: () => boolean }} opciones  seguir: false si se cerró la sesión a mitad
 * @returns {Promise<{ hechas: object[], yaEntregadas: object[], fallidas: object[], sinConfirmar: object[],
 *     contadores: Map<number, object>, corte: Error|null }>}
 */
export async function entregarLineas(lineas, entregarUna, { deshacer = false, seguir = () => true } = {}) {
    const resultado = {
        hechas: [],
        yaEntregadas: [],
        fallidas: [],
        sinConfirmar: [],
        contadores: new Map(),
        corte: null
    };
    for (const [indice, linea] of lineas.entries()) {
        if (!seguir()) break;
        try {
            const { comanda } = await entregarUna(linea);
            resultado.contadores.set(linea.id, comanda);
            resultado.hechas.push(linea);
        } catch (error) {
            if (cortaLaEntrega(error)) {
                resultado.corte = error;
                resultado.sinConfirmar.push(...lineas.slice(indice));
                break;
            }
            // Un 5xx puede llegar después de guardar (por ejemplo, si el proxy cortó la espera): no se afirma que falló
            if (error.estado >= 500) {
                resultado.sinConfirmar.push(linea);
                continue;
            }
            if (error.comanda) resultado.contadores.set(linea.id, error.comanda);
            const seAdelantaron = !deshacer && error.comanda?.entregado >= linea.entregado + linea.cantidad;
            if (seAdelantaron) resultado.yaEntregadas.push(linea);
            else resultado.fallidas.push({ ...linea, motivo: motivoDeFallo(error) });
        }
    }
    return resultado;
}

function motivoDeFallo({ estado, codigo }) {
    if (codigo === 'COMANDA_CAMBIO') return 'cambió mientras tanto';
    if (estado === 404) return 'ya no está en la orden';
    return 'el sistema no pudo guardarlo';
}

const nombres = (lineas) => lineas.map(({ nombre }) => nombre).join(', ');

// Qué decir cuando algo no salió como se pidió. '' si salió todo: alcanza con ver que la tarjeta se va.
export function textoEntrega(titulo, { hechas, yaEntregadas, fallidas, sinConfirmar }, deshacer = false) {
    const partes = [];
    if (fallidas.length) {
        const detalle = fallidas.map(({ nombre, motivo }) => `${nombre} (${motivo})`).join(', ');
        partes.push(`${deshacer ? 'No se pudo deshacer' : 'No se entregó'}: ${detalle}.`);
    }
    if (sinConfirmar.length) partes.push(`Sin confirmar: ${nombres(sinConfirmar)}. Revisa la lista antes de repetir.`);
    if (yaEntregadas.length) partes.push(`Otra persona ya entregó: ${nombres(yaEntregadas)}.`);
    if (partes.length && hechas.length) partes.push(`Lo demás quedó ${deshacer ? 'como antes' : 'entregado'}.`);
    return partes.length ? `${titulo}. ${partes.join(' ')}` : '';
}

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

export function textoEdicion({ cantidad, empezadas }) {
    if (!empezadas) return 'Pendiente: cocina todavía no empezó.';
    if (empezadas < cantidad) {
        return `Cocina ya empezó ${empezadas} de ${cantidad}: puedes bajar hasta ${empezadas}, pero no quitar la línea.`;
    }
    return 'Cocina ya lo empezó: no se puede bajar ni quitar. Sí puedes pedir más.';
}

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

export const bs = (valor) => `${Number(valor ?? 0).toFixed(2)} Bs`;

export function datosDeDescuento({ tipo, valor, motivo }) {
    const numero = Number(String(valor).replace(',', '.'));
    const comentario = String(motivo).trim();
    if (!Number.isFinite(numero) || numero <= 0) return { error: 'Escribe un valor mayor que 0.' };
    if (tipo === 'porcentaje' && numero > 100) return { error: 'El porcentaje no puede pasar de 100.' };
    if (!comentario) return { error: 'El motivo es obligatorio.' };
    if (comentario.length > 255) return { error: 'El motivo puede tener hasta 255 caracteres.' };
    return { cuerpo: { [tipo === 'porcentaje' ? 'porcentaje' : 'monto']: numero, comentario } };
}
