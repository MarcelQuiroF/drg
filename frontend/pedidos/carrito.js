// Carrito del mesero y clave del pedido. Sin DOM, para probarlo con node --test: es la parte que
// evita que un reintento por mala señal mande el mismo pedido dos veces (#202).
export const MAX_LINEAS = 30;
export const MAX_UNIDADES = 50;
export const MAX_COMENTARIO = 255;
const PREFIJO = 'drg_pedidos_carrito_';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export const carritoVacio = () => ({ lineas: [], envio: null });

export function nuevaClave(cripto = globalThis.crypto) {
    if (typeof cripto?.randomUUID === 'function') return cripto.randomUUID();
    // randomUUID solo existe en HTTPS o localhost. getRandomValues funciona en cualquier contexto.
    const bytes = cripto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6] & 0x0f) | 0x40;
    bytes[8] = (bytes[8] & 0x3f) | 0x80;
    const hex = [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function agregarProducto(carrito, producto) {
    if (carrito.envio) return carrito;
    const indice = carrito.lineas.findIndex((linea) => linea.producto_id === producto.id && !linea.comentario);
    if (indice >= 0) return cambiarCantidad(carrito, indice, 1);
    if (carrito.lineas.length >= MAX_LINEAS) return carrito;
    const linea = { producto_id: producto.id, nombre: producto.nombre, cantidad: 1, comentario: '' };
    return { ...carrito, lineas: [...carrito.lineas, linea] };
}

export function cambiarCantidad(carrito, indice, cambio) {
    const linea = carrito.lineas[indice];
    if (carrito.envio || !linea) return carrito;
    const cantidad = Math.min(MAX_UNIDADES, linea.cantidad + cambio);
    const lineas =
        cantidad < 1
            ? carrito.lineas.filter((_, i) => i !== indice)
            : carrito.lineas.map((item, i) => (i === indice ? { ...item, cantidad } : item));
    return { ...carrito, lineas };
}

export function ponerComentario(carrito, indice, texto) {
    if (carrito.envio || !carrito.lineas[indice]) return carrito;
    const comentario = String(texto).slice(0, MAX_COMENTARIO);
    return {
        ...carrito,
        lineas: carrito.lineas.map((linea, i) => (i === indice ? { ...linea, comentario } : linea))
    };
}

export const unidades = (carrito) => carrito.lineas.reduce((suma, { cantidad }) => suma + cantidad, 0);

// Une las líneas iguales (mismo producto y mismo comentario), como lo hace el servidor, para avisar
// antes de enviar si una suma pasa del límite.
export function lineasDelPedido(carrito) {
    const juntas = new Map();
    for (const { producto_id, nombre, cantidad, comentario } of carrito.lineas) {
        const texto = comentario.trim();
        const clave = JSON.stringify([producto_id, texto]);
        const actual = juntas.get(clave) ?? { producto_id, nombre, cantidad: 0, comentario: texto };
        actual.cantidad += cantidad;
        juntas.set(clave, actual);
    }
    const lineas = [...juntas.values()];
    if (!lineas.length) return { error: 'Agrega al menos un producto.' };
    const pasada = lineas.find(({ cantidad }) => cantidad > MAX_UNIDADES);
    if (pasada) return { error: `${pasada.nombre}: máximo ${MAX_UNIDADES} unidades por línea.` };
    return { lineas };
}

// La clave nace al tocar "Enviar" y se conserva en cada reintento del mismo pedido.
export function prepararEnvio(carrito, generarClave = nuevaClave) {
    if (carrito.envio) return { carrito };
    const { lineas, error } = lineasDelPedido(carrito);
    if (error) return { error };
    return { carrito: { ...carrito, envio: { clave: generarClave(), lineas } } };
}

export const cuerpoDelEnvio = ({ clave, lineas }) => ({
    clave,
    lineas: lineas.map(({ producto_id, cantidad, comentario }) => ({
        producto_id,
        cantidad,
        ...(comentario ? { comentario } : {})
    }))
});

export const envioIncierto = (error) => Boolean(error.sinConexion) || error.estado >= 500;

export function leerCarrito(almacen, mesaId) {
    try {
        const guardado = JSON.parse(almacen.getItem(PREFIJO + mesaId));
        const lineas = (Array.isArray(guardado?.lineas) ? guardado.lineas : [])
            .filter(
                (linea) =>
                    Number.isInteger(linea?.producto_id) &&
                    typeof linea.nombre === 'string' &&
                    Number.isInteger(linea.cantidad) &&
                    linea.cantidad >= 1 &&
                    linea.cantidad <= MAX_UNIDADES &&
                    typeof linea.comentario === 'string'
            )
            .slice(0, MAX_LINEAS);
        const envio = guardado?.envio;
        const envioValido =
            typeof envio?.clave === 'string' &&
            UUID.test(envio.clave) &&
            Array.isArray(envio.lineas) &&
            envio.lineas.length > 0;
        return { lineas, envio: envioValido ? envio : null };
    } catch {
        return carritoVacio();
    }
}

export function guardarCarrito(almacen, mesaId, carrito) {
    try {
        if (carrito.lineas.length || carrito.envio) almacen.setItem(PREFIJO + mesaId, JSON.stringify(carrito));
        else almacen.removeItem(PREFIJO + mesaId);
    } catch {
        // Sin espacio o en modo privado: el carrito sigue en memoria.
    }
}

export function borrarCarritos(almacen) {
    try {
        const claves = Array.from({ length: almacen.length }, (_, i) => almacen.key(i));
        for (const clave of claves.filter((nombre) => nombre?.startsWith(PREFIJO))) {
            almacen.removeItem(clave);
        }
    } catch {
        // Nada que borrar.
    }
}
