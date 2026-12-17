// Entrada por persona en el POS (#233, RF-70, ADR-014). Funciones sin DOM, para probarlas con node --test
// (frontend/tests/entrada.test.js).
//
// El POS no calcula dinero (ADR-009): el precio de la entrada y el total de la orden los manda la API. Aquí solo
// se arman textos y se decide qué botones se ven.

export const MODO_ENTRADA = 'ENTRADA';
export const MODO_TAMANO = 'TAMANO';

const textoBs = (valor) => Number(valor ?? 0).toFixed(2);

// Una línea de juegos de la orden: ¿es la entrada por persona? (los préstamos traen `Juego`, la entrada no)
export const esLineaEntrada = (linea) => linea?.tipo === 'ENTRADA';

// El modo y el precio del local, de GET /configuracion (para una mesa que todavía no tiene orden).
// `valor` del precio llega como "10.00"; el del modo, como texto.
export const modoDelLocal = (filas) => {
    const buscar = (clave) => (Array.isArray(filas) ? filas.find((f) => f.clave === clave)?.valor : undefined);
    const modo = buscar('modo_cobro_juegos') === MODO_ENTRADA ? MODO_ENTRADA : MODO_TAMANO;
    const precio = buscar('precio_entrada');
    return { modo_juegos: modo, precio_entrada: modo === MODO_ENTRADA && precio != null ? String(precio) : null };
};

// Texto de la franja que va arriba de la orden. `precio_entrada` solo existe si la orden empezó en entrada.
export const textoModo = (orden) => {
    if (orden?.modo_juegos === MODO_ENTRADA) return `Entrada por persona · ${textoBs(orden.precio_entrada)} Bs`;
    return 'Por juego';
};

// Cuántas personas tiene cargadas la orden (0 si no hay línea de entrada)
export const personasCargadas = (lineasJuegos) => {
    const entrada = (lineasJuegos ?? []).find(esLineaEntrada);
    return entrada ? Number(entrada.cantidad) || 0 : 0;
};

// "Entrada × 4 — 40.00 Bs" (el subtotal es precio guardado × unidades, como el resto de la lista)
export const textoLineaEntrada = (linea) => {
    const cantidad = Number(linea.cantidad) || 0;
    const subtotal = Number(linea.precio_unitario ?? 0) * cantidad;
    return `Entrada × ${cantidad} — ${textoBs(subtotal)} Bs`;
};

// ¿Se ofrece cambiar el modo de la orden? Solo sin juegos ni entradas cargadas (si no, el servidor responde 409).
// Una orden que empezó por tamaño no tiene precio de entrada y no puede pasar a entrada (D7 del plan de #228).
// Devuelve null o { modo, texto }.
export const opcionCambioModo = (orden, lineasJuegos) => {
    if (!orden || (lineasJuegos ?? []).length > 0) return null;
    if (orden.modo_juegos === MODO_ENTRADA) return { modo: MODO_TAMANO, texto: 'Cobrar esta orden por juego' };
    if (orden.precio_entrada != null) return { modo: MODO_ENTRADA, texto: 'Volver a entrada por persona' };
    return null;
};

// El contador del POS: nunca baja de 0 ni sube de 999 (el mismo límite que la API)
export const MAXIMO_PERSONAS = 999;
export const ajustarPersonas = (actual, cambio) =>
    Math.min(MAXIMO_PERSONAS, Math.max(0, (Number(actual) || 0) + cambio));

// El mensaje de un error de la API (400/409…); ningún error queda en silencio
export const mensajeDeError = (datos, respaldo) =>
    typeof datos?.message === 'string' && datos.message.trim() !== '' ? datos.message : respaldo;

// #263: la entrada es una sola línea y no se parte en una nueva como un producto. Con un descuento propio, las
// personas que se suman lo heredarían, así que el servidor responde 409 ITEM_CON_DESCUENTO. El POS avisa antes
// de mandar el pedido (el servidor sigue siendo el que decide). Bajar las personas no se frena aquí.
export const AVISO_ENTRADA_CON_DESCUENTO =
    'La entrada tiene un descuento propio y las personas nuevas lo heredarían: para sumar personas, quite primero el descuento.';

// `listaDescuentos` es la `lista_descuentos` de GET /ordenes/:id/cuenta; un descuento propio trae item { tipo, id }.
// Devuelve el aviso, o null si se puede mandar.
export const avisoAlSumarPersonas = (lineasJuegos, listaDescuentos, nuevas) => {
    const entrada = (lineasJuegos ?? []).find(esLineaEntrada);
    if (!entrada || nuevas <= (Number(entrada.cantidad) || 0)) return null;
    const conDescuento = (listaDescuentos ?? []).some((d) => d.item?.tipo === 'juego' && d.item.id === entrada.id);
    return conDescuento ? AVISO_ENTRADA_CON_DESCUENTO : null;
};
