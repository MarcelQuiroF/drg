// La cola del modo sin internet (#312, ADR-016 decisiones 3, 5 y 6), sin DOM ni almacenamiento para
// probarla con node --test. La cola solo crece: cada acción es una operación con su UUID (quitar es otra
// operación). Lo que se ve en pantalla es la foto del servidor con la cola aplicada encima (proyectar).
// Aquí no se calcula dinero: cada línea lleva el precio de la foto y el total lo calcula el servidor.

// Los mismos límites que valida POST /sin-conexion/lotes: una operación inválida rechaza el lote entero
export const MAX_UNIDADES = 50;
export const MAX_PERSONAS = 999;
export const LARGO_COMENTARIO = 255;
export const MAX_OPERACIONES = 100;
const MAX_LINEAS_IMPRESION = 100;

export const mapaVacio = () => ({ ordenes: {}, lineas: {} });

const invertir = (objeto, clave) => new Map(Object.entries(objeto).map(([uuid, valor]) => [clave(valor), uuid]));

const mismaLinea = (a, b) => a.tipo === b.tipo && (b.uuid !== undefined ? a.uuid === b.uuid : a.id === b.id);

// Las órdenes de la foto. Una orden o una línea que la caja creó sin internet se sigue nombrando por su
// UUID aunque el servidor ya le haya dado un id (`mapa`): así las operaciones de una orden quedan juntas,
// y el servidor sabe que esa línea se pidió sin internet (entró como entregada).
function ordenesDeLaFoto(foto, mapa) {
    const uuidDeOrden = invertir(mapa.ordenes, (id) => id);
    const uuidDeLinea = invertir(mapa.lineas, (l) => `${l.tipo}:${l.id}`);
    const refDeLinea = (tipo, id) => {
        const uuid = uuidDeLinea.get(`${tipo}:${id}`);
        return uuid ? { tipo, uuid } : { tipo, id };
    };
    return foto.ordenes.map((orden) => {
        const conDescuento = (campo, id) => orden.descuentos.some((d) => d[campo] === id);
        const productos = orden.productos.map((linea) => {
            const ref = refDeLinea('producto', linea.id);
            return {
                ref,
                nombre: linea.Producto?.nombre ?? 'Producto',
                zona: linea.Producto?.zona?.toUpperCase() ?? null,
                cantidad: linea.cantidad,
                precio: linea.precio_unitario,
                comentario: linea.comentario,
                impresa: linea.cantidad_impresa ?? 0,
                // Lo que cocina ya empezó no se quita (#43). Lo pedido sin internet entró como entregado.
                quitables: ref.uuid ? linea.cantidad : Math.min(linea.cantidad, linea.cantidad_recibido ?? 0),
                conDescuento: conDescuento('contenedor_producto_id', linea.id)
            };
        });
        const juegos = orden.juegos
            .filter((linea) => linea.tipo !== 'ENTRADA')
            .map((linea) => ({
                ref: refDeLinea('juego', linea.id),
                nombre: linea.Juego?.nombre ?? 'Juego',
                zona: null,
                cantidad: linea.cantidad,
                precio: linea.precio_unitario,
                comentario: linea.comentario,
                impresa: 0,
                quitables: linea.cantidad,
                conDescuento: conDescuento('contenedor_juego_id', linea.id)
            }));
        const entrada = orden.juegos.find((linea) => linea.tipo === 'ENTRADA');
        return {
            ref: uuidDeOrden.get(orden.id) ?? orden.id,
            id: orden.id,
            mesa_id: orden.mesa_id,
            modo_juegos: orden.modo_juegos,
            lineas: [...productos, ...juegos],
            personas: entrada?.cantidad ?? 0,
            entradaConDescuento: entrada ? conDescuento('contenedor_juego_id', entrada.id) : false,
            pagado: Number(orden.pagado) || 0,
            conDescuentos: orden.descuentos.length > 0,
            total: orden.total,
            cambiada: false
        };
    });
}

const lineaNueva = (datos) => ({ impresa: 0, conDescuento: false, ...datos, quitables: datos.cantidad });

const APLICAR = {
    PEDIR(orden, { lineas }, { productos }) {
        for (const l of lineas) {
            const ref = { tipo: 'producto', uuid: l.uuid };
            if (orden.lineas.some((otra) => mismaLinea(otra.ref, ref))) continue;
            const producto = productos.get(l.producto_id);
            orden.lineas.push(
                lineaNueva({
                    ref,
                    nombre: producto?.nombre ?? 'Producto',
                    zona: producto?.zona?.toUpperCase() ?? null,
                    cantidad: l.cantidad,
                    precio: l.precio,
                    comentario: l.comentario
                })
            );
        }
    },
    PRESTAR_JUEGO(orden, datos, { juegos }) {
        const ref = { tipo: 'juego', uuid: datos.linea };
        if (orden.lineas.some((otra) => mismaLinea(otra.ref, ref))) return;
        orden.lineas.push(
            lineaNueva({
                ref,
                nombre: juegos.get(datos.juego_id)?.nombre ?? 'Juego',
                zona: null,
                cantidad: datos.cantidad,
                precio: datos.precio,
                comentario: datos.comentario
            })
        );
    },
    ENTRADA(orden, { personas }) {
        orden.personas = personas;
    },
    QUITAR(orden, { linea: ref, cantidad }) {
        const linea = orden.lineas.find((l) => mismaLinea(l.ref, ref));
        if (!linea) return;
        linea.cantidad -= cantidad;
        linea.quitables = Math.max(0, linea.quitables - cantidad);
        if (linea.cantidad <= 0) orden.lineas.splice(orden.lineas.indexOf(linea), 1);
    },
    IMPRIMIR(orden, { lineas }) {
        for (const { linea: ref, cantidad } of lineas) {
            const linea = orden.lineas.find((l) => mismaLinea(l.ref, ref));
            if (linea) linea.impresa += cantidad;
        }
    }
};

/** La foto con la cola aplicada: las órdenes abiertas como las dejó la caja. No modifica la foto. */
export function proyectar(foto, cola, mapa = mapaVacio()) {
    const catalogo = {
        productos: new Map(foto.productos.map((p) => [p.id, p])),
        juegos: new Map(foto.juegos.map((j) => [j.id, j]))
    };
    const ordenes = new Map(ordenesDeLaFoto(foto, mapa).map((o) => [o.ref, o]));
    for (const op of cola) {
        if (op.tipo === 'ABRIR_ORDEN') {
            if (!ordenes.has(op.orden)) {
                ordenes.set(op.orden, {
                    ref: op.orden,
                    id: null,
                    mesa_id: op.datos.mesa_id,
                    modo_juegos: op.datos.modo_juegos,
                    lineas: [],
                    personas: 0,
                    entradaConDescuento: false,
                    pagado: 0,
                    conDescuentos: false,
                    total: null,
                    cambiada: true
                });
            }
            continue;
        }
        const orden = ordenes.get(op.orden);
        if (!orden) continue;
        orden.cambiada = true;
        if (op.tipo === 'LIBERAR_MESA') ordenes.delete(op.orden);
        else APLICAR[op.tipo]?.(orden, op.datos, catalogo);
    }
    return [...ordenes.values()];
}

export const ordenDeMesa = (ordenes, mesaId) => ordenes.find((o) => o.mesa_id === mesaId) ?? null;

export function mesaOcupada(mesa, foto, ordenes) {
    if (ordenDeMesa(ordenes, mesa.id)) return true;
    // Ocupada en la foto sin una orden a la vista. Si la orden estaba y se liberó sin internet, está libre.
    return mesa.estado === 1 && !foto.ordenes.some((o) => o.mesa_id === mesa.id);
}

export const pendienteDeImprimir = (linea) => Math.max(0, linea.cantidad - linea.impresa);

// ---------------------------------------------------------------------------------------------
// Las acciones: cada una revisa las reglas de siempre y devuelve las operaciones que van a la cola
// ({ tipo, orden, datos }), o lanza un Error con el mensaje para la persona.
// ---------------------------------------------------------------------------------------------

function cantidadValida(valor) {
    const cantidad = Number(valor);
    if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > MAX_UNIDADES) {
        throw new Error(`La cantidad tiene que ser un número entero de 1 a ${MAX_UNIDADES}.`);
    }
    return cantidad;
}

function comentarioValido(valor) {
    const texto = String(valor ?? '').trim();
    if (texto.length > LARGO_COMENTARIO) {
        throw new Error(`El comentario puede tener como máximo ${LARGO_COMENTARIO} caracteres.`);
    }
    return texto === '' ? null : texto;
}

// La orden de la mesa; si no hay, la operación que la abre con el modo y el precio de la foto
function abrirSiHaceFalta(foto, ordenes, mesaId, nuevoId) {
    const abierta = ordenDeMesa(ordenes, mesaId);
    if (abierta) return { ref: abierta.ref, modo: abierta.modo_juegos, orden: abierta, ops: [] };
    const mesa = foto.mesas.find((m) => m.id === mesaId);
    if (!mesa) throw new Error('La mesa no está en la foto.');
    if (mesaOcupada(mesa, foto, ordenes)) throw new Error('La mesa está ocupada.');
    const ref = nuevoId();
    const { modo_cobro_juegos: modo, precio_entrada: precio } = foto.configuracion;
    const datos = {
        mesa_id: mesaId,
        modo_juegos: modo,
        ...(modo === 'ENTRADA' ? { precio_entrada: Number(precio) } : {})
    };
    return { ref, modo, orden: null, ops: [{ tipo: 'ABRIR_ORDEN', orden: ref, datos }] };
}

export function agregarProducto(foto, ordenes, { mesaId, productoId, cantidad, comentario }, nuevoId) {
    const producto = foto.productos.find((p) => p.id === productoId);
    if (!producto || producto.estado === false) throw new Error('El producto no está disponible.');
    const linea = {
        producto_id: productoId,
        cantidad: cantidadValida(cantidad),
        precio: Number(producto.precio),
        comentario: comentarioValido(comentario)
    };
    const { ref, ops } = abrirSiHaceFalta(foto, ordenes, mesaId, nuevoId);
    const datos = { pedido: nuevoId(), lineas: [{ uuid: nuevoId(), ...linea }] };
    return [...ops, { tipo: 'PEDIR', orden: ref, datos }];
}

export function prestarJuego(foto, ordenes, { mesaId, juegoId, cantidad, comentario }, nuevoId) {
    const juego = foto.juegos.find((j) => j.id === juegoId);
    if (juego?.tamano?.precio === undefined || juego.tamano.precio === null) {
        throw new Error('El juego no tiene precio en la foto.');
    }
    const datos = {
        juego_id: juegoId,
        cantidad: cantidadValida(cantidad),
        precio: Number(juego.tamano.precio),
        comentario: comentarioValido(comentario)
    };
    const { ref, modo, ops } = abrirSiHaceFalta(foto, ordenes, mesaId, nuevoId);
    if (modo === 'ENTRADA') throw new Error('La orden cobra la entrada por persona: los juegos no se prestan sueltos.');
    return [...ops, { tipo: 'PRESTAR_JUEGO', orden: ref, datos: { linea: nuevoId(), ...datos } }];
}

export function fijarPersonas(foto, ordenes, { mesaId, personas }, nuevoId) {
    if (!Number.isInteger(personas) || personas < 0 || personas > MAX_PERSONAS) {
        throw new Error(`Las personas van de 0 a ${MAX_PERSONAS}.`);
    }
    const { ref, modo, orden, ops } = abrirSiHaceFalta(foto, ordenes, mesaId, nuevoId);
    if (modo !== 'ENTRADA') throw new Error('Esta orden cobra por juego, no por entrada.');
    const antes = orden?.personas ?? 0;
    if (personas === antes) return [];
    if (orden?.entradaConDescuento) throw new Error('La entrada tiene un descuento: se cambia con internet.');
    if (orden?.pagado > 0 && personas < antes) throw new Error('La orden tiene pagos: se cambia con internet.');
    return [...ops, { tipo: 'ENTRADA', orden: ref, datos: { personas } }];
}

export function quitar(ordenes, { mesaId, linea: ref, cantidad = 1 }) {
    const orden = ordenDeMesa(ordenes, mesaId);
    const linea = orden?.lineas.find((l) => mismaLinea(l.ref, ref));
    if (!linea) throw new Error('El ítem ya no está en la orden.');
    if (orden.pagado > 0) throw new Error('La orden tiene pagos: se quita con internet.');
    if (linea.conDescuento) throw new Error('El ítem tiene un descuento: se quita con internet.');
    if (cantidad > linea.quitables) throw new Error('Cocina ya empezó este ítem: no se puede quitar.');
    const quedaVacia = orden.lineas.length === 1 && cantidad === linea.cantidad && orden.personas === 0;
    if (quedaVacia && orden.conDescuentos) throw new Error('La orden quedaría solo con descuentos.');
    return [{ tipo: 'QUITAR', orden: orden.ref, datos: { linea: ref, cantidad } }];
}

export function liberarMesa(ordenes, { mesaId }) {
    const orden = ordenDeMesa(ordenes, mesaId);
    if (!orden) throw new Error('La mesa no tiene una orden.');
    if (orden.lineas.length > 0 || orden.personas > 0 || orden.pagado > 0 || orden.conDescuentos) {
        throw new Error('Solo se libera una mesa con la orden vacía.');
    }
    return [{ tipo: 'LIBERAR_MESA', orden: orden.ref, datos: {} }];
}

// Imprime todo lo que falta de una zona (lo impreso no se repite, #293)
export function imprimirZona(ordenes, { mesaId, zona }) {
    const orden = ordenDeMesa(ordenes, mesaId);
    const lineas = (orden?.lineas ?? [])
        .filter((l) => l.zona === zona && pendienteDeImprimir(l) > 0)
        .slice(0, MAX_LINEAS_IMPRESION)
        .map((l) => ({ linea: l.ref, cantidad: pendienteDeImprimir(l) }));
    if (lineas.length === 0) throw new Error('No falta imprimir nada de esta zona.');
    return [{ tipo: 'IMPRIMIR', orden: orden.ref, datos: { zona, lineas } }];
}

// ---------------------------------------------------------------------------------------------
// La subida (decisión 7)
// ---------------------------------------------------------------------------------------------

// Lotes en el orden de la cola: hasta 100 operaciones seguidas de la misma jornada y la misma sesión
export function armarLotes(cola, nuevoId) {
    const lotes = [];
    for (const { clave, tipo, orden, datos, ocurrio_en, jornada_id, foto_en, sesion } of cola) {
        let lote = lotes.at(-1);
        if (
            !lote ||
            lote.jornada_id !== jornada_id ||
            lote.sesion !== sesion ||
            lote.operaciones.length === MAX_OPERACIONES
        ) {
            lote = { clave: nuevoId(), jornada_id, foto_en, sesion, dispositivo: 'caja', operaciones: [] };
            lotes.push(lote);
        }
        lote.operaciones.push({ clave, tipo, orden, datos, ocurrio_en });
    }
    return lotes;
}

/**
 * Sube la cola. `enviar(lote)` devuelve { ok, status, cuerpo } y lanza si no hubo respuesta.
 * Sin respuesta o con un 5xx lanza: no se confirma nada y todo se reenvía después (el servidor no
 * duplica). Un 4xx rechaza ese lote entero: se confirman los anteriores y los demás esperan.
 * @returns {{ claves: string[], operaciones: object[], error: string|null }}
 */
export async function subirCola(cola, enviar, nuevoId) {
    const claves = [];
    const operaciones = [];
    for (const lote of armarLotes(cola, nuevoId)) {
        const { ok, status, cuerpo } = await enviar(lote);
        if (!ok) {
            if (status >= 500) throw new Error('El servidor falló al recibir la cola.');
            return { claves, operaciones, error: cuerpo?.message || 'El servidor rechazó la cola.' };
        }
        claves.push(...lote.operaciones.map((op) => op.clave));
        operaciones.push(...cuerpo.operaciones);
    }
    return { claves, operaciones, error: null };
}

// Qué id le tocó en el servidor a cada UUID subido; se olvida lo que ya no está en la foto nueva
export function actualizarMapa(mapa, operaciones, foto) {
    const nuevo = { ordenes: { ...mapa.ordenes }, lineas: { ...mapa.lineas } };
    for (const op of operaciones) {
        if (op.estado !== 'APLICADA') continue;
        if (op.tipo === 'ABRIR_ORDEN' && op.orden_id) nuevo.ordenes[op.orden] = op.orden_id;
        const tipo = { PEDIR: 'producto', PRESTAR_JUEGO: 'juego' }[op.tipo];
        if (tipo) for (const [uuid, id] of Object.entries(op.ids ?? {})) nuevo.lineas[uuid] = { tipo, id };
    }
    const ordenes = new Set(foto.ordenes.map((o) => o.id));
    const lineas = new Set(
        foto.ordenes.flatMap((o) => [
            ...o.productos.map((l) => `producto:${l.id}`),
            ...o.juegos.map((l) => `juego:${l.id}`)
        ])
    );
    for (const [uuid, id] of Object.entries(nuevo.ordenes)) if (!ordenes.has(id)) delete nuevo.ordenes[uuid];
    for (const [uuid, l] of Object.entries(nuevo.lineas)) {
        if (!lineas.has(`${l.tipo}:${l.id}`)) delete nuevo.lineas[uuid];
    }
    return nuevo;
}
