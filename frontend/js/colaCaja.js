// La cola del modo sin internet (#312, ADR-016 decisiones 3, 5 y 6), sin DOM ni almacenamiento para
// probarla con node --test. La cola solo crece: cada acción es una operación con su UUID (quitar es otra
// operación). Lo que se ve en pantalla es la foto del servidor con la cola aplicada encima (proyectar).
// El dinero (#316) sale de los módulos que también usa el servidor (compartido/): cada línea lleva el precio
// de la foto y el total es el que el servidor va a calcular al subir la cola.
import { TOLERANCIA_CENTAVOS, aBs, aCentavos, montoEnCentavos, textoBs } from './compartido/dinero.js';
import { calcularTotales, nominal } from './compartido/totales.js';
import { nombreDeZona } from './comanda.js';
import { armarPedido } from './descuento.js';

// Los mismos límites que valida POST /sin-conexion/lotes: una operación inválida rechaza el lote entero
export const MAX_UNIDADES = 50;
export const MAX_PERSONAS = 999;
export const LARGO_COMENTARIO = 255;
export const MAX_OPERACIONES = 100;
const MAX_LINEAS_IMPRESION = 100;

// Lo que cabe en las columnas de dinero (numeric(10,2)): un monto mayor lo rechaza la base al subir
const MAXIMO_CENTAVOS = 9_999_999_999;

export const mapaVacio = () => ({ ordenes: {}, lineas: {}, descuentos: {} });

const invertir = (objeto, clave) => new Map(Object.entries(objeto).map(([uuid, valor]) => [clave(valor), uuid]));

const mismaLinea = (a, b) => a.tipo === b.tipo && (b.uuid !== undefined ? a.uuid === b.uuid : a.id === b.id);

// Las órdenes de la foto. Una orden o una línea que la caja creó sin internet se sigue nombrando por su
// UUID aunque el servidor ya le haya dado un id (`mapa`): así las operaciones de una orden quedan juntas,
// y el servidor sabe que esa línea se pidió sin internet (entró como entregada).
function ordenesDeLaFoto(foto, mapa) {
    const uuidDeOrden = invertir(mapa.ordenes, (id) => id);
    const uuidDeLinea = invertir(mapa.lineas, (l) => `${l.tipo}:${l.id}`);
    const uuidDeDescuento = invertir(mapa.descuentos ?? {}, (id) => id);
    const refDeLinea = (tipo, id) => {
        const uuid = uuidDeLinea.get(`${tipo}:${id}`);
        return uuid ? { tipo, uuid } : { tipo, id };
    };
    return foto.ordenes.map((orden) => {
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
                pagadas: linea.cantidad_pagada ?? 0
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
                pagadas: linea.cantidad_pagada ?? 0
            }));
        const entrada = orden.juegos.find((linea) => linea.tipo === 'ENTRADA');
        const itemDe = (d) => {
            if (d.contenedor_producto_id) return refDeLinea('producto', d.contenedor_producto_id);
            if (!d.contenedor_juego_id) return null;
            return d.contenedor_juego_id === entrada?.id
                ? { tipo: 'entrada' }
                : refDeLinea('juego', d.contenedor_juego_id);
        };
        return {
            ref: uuidDeOrden.get(orden.id) ?? orden.id,
            id: orden.id,
            mesa_id: orden.mesa_id,
            modo_juegos: orden.modo_juegos,
            lineas: [...productos, ...juegos],
            personas: entrada?.cantidad ?? 0,
            precioEntrada: entrada?.precio_unitario ?? orden.precio_entrada ?? null,
            entradasPagadas: entrada?.cantidad_pagada ?? 0,
            // En el orden en que se aplicaron (por id), como los calcula el servidor
            descuentos: orden.descuentos.map((d) => ({
                ref: uuidDeDescuento.get(d.id) ?? d.id,
                monto: aCentavos(d.monto || 0),
                porcentaje: Number(d.porcentaje || 0),
                motivo: d.comentario,
                item: itemDe(d),
                // Una foto guardada antes de #316 no lo dice: ante la duda no se quita sin internet
                esCanje: d.es_canje !== false
            })),
            pagado: aCentavos(orden.pagado || 0) // centavos
        };
    });
}

const lineaNueva = (datos) => ({ impresa: 0, pagadas: 0, ...datos, quitables: datos.cantidad });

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
    },
    DESCONTAR(orden, { descuento: ref, item, porcentaje = 0, monto = 0, motivo }) {
        if (orden.descuentos.some((d) => d.ref === ref)) return;
        const valor = { monto: aCentavos(monto), porcentaje };
        orden.descuentos.push({ ref, ...valor, motivo, item: item ?? null, esCanje: false });
    },
    QUITAR_DESCUENTO(orden, { descuento: ref }) {
        orden.descuentos = orden.descuentos.filter((d) => d.ref !== ref);
    },
    COBRAR(orden, { pagos }) {
        orden.pagado += sumaDePagos(pagos);
    }
};

const sumaDePagos = (pagos) => pagos.reduce((suma, pago) => suma + aCentavos(pago.monto), 0);

// La orden queda cobrada y la mesa libre: ya no está entre las abiertas
const cierra = (op) => op.tipo === 'CERRAR_SIN_PAGO' || (op.tipo === 'COBRAR' && op.datos.cierra);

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
                    precioEntrada: op.datos.precio_entrada ?? null,
                    entradasPagadas: 0,
                    descuentos: [],
                    pagado: 0
                });
            }
            continue;
        }
        const orden = ordenes.get(op.orden);
        if (!orden) continue;
        if (op.tipo === 'LIBERAR_MESA' || cierra(op)) ordenes.delete(op.orden);
        else APLICAR[op.tipo]?.(orden, op.datos, catalogo);
    }
    return [...ordenes.values()];
}

export const ordenDeMesa = (ordenes, mesaId) => ordenes.find((o) => o.mesa_id === mesaId) ?? null;

export function mesaOcupada(mesa, foto, ordenes) {
    if (ordenDeMesa(ordenes, mesa.id)) return true;
    // Ocupada en la foto sin una orden a la vista. Si la orden estaba y se liberó o se cobró sin internet,
    // está libre.
    return mesa.estado === 1 && !foto.ordenes.some((o) => o.mesa_id === mesa.id);
}

export const pendienteDeImprimir = (linea) => Math.max(0, linea.cantidad - linea.impresa);

// ---------------------------------------------------------------------------------------------
// La cuenta de una orden (#316): el mismo cálculo del servidor, en centavos
// ---------------------------------------------------------------------------------------------

const ENTRADA = Object.freeze({ tipo: 'entrada' });
const claveDeRef = (ref) => `${ref.tipo}:${ref.uuid ?? ref.id ?? ''}`;

// Lo que se puede cobrar o descontar: las líneas y la entrada por persona
export const itemsDe = (orden) => [
    ...orden.lineas,
    ...(orden.personas > 0
        ? [
              {
                  ref: ENTRADA,
                  nombre: 'Entrada',
                  cantidad: orden.personas,
                  precio: orden.precioEntrada,
                  pagadas: orden.entradasPagadas
              }
          ]
        : [])
];

function totalesDe(orden, descuentos = orden.descuentos) {
    return calcularTotales({
        lineas: itemsDe(orden).map((item) => ({
            clave: claveDeRef(item.ref),
            precio: aCentavos(item.precio),
            cantidad: item.cantidad
        })),
        // La posición hace de id: es el orden en que se aplicaron
        descuentos: descuentos.map(({ monto, porcentaje, item }, id) => ({
            id,
            monto,
            porcentaje,
            linea: item ? claveDeRef(item) : null
        }))
    });
}

/** La cuenta de una orden, en centavos. `descuentos` trae en `descontado` lo que bajó cada uno. */
export function cuentaDe(orden) {
    const { subtotal, total, descontado } = totalesDe(orden);
    const items = itemsDe(orden);
    const falta = total - orden.pagado;
    return {
        subtotal,
        total,
        pagado: orden.pagado,
        falta,
        descuentos: orden.descuentos.map((d, i) => ({
            ...d,
            descontado: descontado[i],
            alcance: d.item
                ? (items.find((l) => claveDeRef(l.ref) === claveDeRef(d.item))?.nombre ?? 'un producto o juego')
                : 'toda la cuenta'
        })),
        // Dentro de la tolerancia (RN-07) se cierra sin registrar un pago
        seCierraSinPago: items.length > 0 && falta <= TOLERANCIA_CENTAVOS
    };
}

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
        throw new Error(`La nota puede tener como máximo ${LARGO_COMENTARIO} caracteres.`);
    }
    return texto === '' ? null : texto;
}

// La orden de la mesa; si no hay, la operación que la abre con el modo y el precio de la foto
function abrirSiHaceFalta(foto, ordenes, mesaId, nuevoId) {
    const abierta = ordenDeMesa(ordenes, mesaId);
    if (abierta) return { ref: abierta.ref, modo: abierta.modo_juegos, orden: abierta, ops: [] };
    const mesa = foto.mesas.find((m) => m.id === mesaId);
    if (!mesa) throw new Error('La mesa no está en los datos guardados.');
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
    if (!juego) throw new Error('El juego no está en los datos guardados.');
    if (juego.tamano?.precio == null) {
        // Los datos guardados no cambian hasta que vuelva internet: aunque le asignen un tamaño, aquí no se ve (#549)
        throw new Error(
            `"${juego.nombre}" no tenía tamaño cuando se cortó internet, así que no tiene precio y no se puede agregar.`
        );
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
    if (personas > antes && orden && descuentosDe(orden, ENTRADA).length > 0) {
        throw new Error('La entrada tiene un descuento propio y las personas nuevas lo heredarían: quítalo primero.');
    }
    const op = { tipo: 'ENTRADA', orden: ref, datos: { personas } };
    if (personas < antes) comprobarQueSePuedeBajar(orden, ENTRADA, personas, op);
    return [...ops, op];
}

const descuentosDe = (orden, ref) => orden.descuentos.filter((d) => d.item && claveDeRef(d.item) === claveDeRef(ref));

// Las reglas del servidor para bajar o quitar un ítem (orderUtils.js: #36, #44, #248). Si aquí pasara algo
// que el servidor rechaza, al subir quedaría en conflicto la orden entera, con sus cobros.
function comprobarQueSePuedeBajar(orden, ref, nueva, op) {
    const item = itemsDe(orden).find((l) => claveDeRef(l.ref) === claveDeRef(ref));
    if (nueva < item.pagadas) throw new Error(`Ya se cobraron ${item.pagadas} unidad(es) de este producto o juego.`);
    const propios = descuentosDe(orden, ref);
    const bruto = aCentavos(item.precio) * nueva;
    if (propios.length > 0 && (nueva === 0 || propios.reduce((s, d) => s + nominal(d, bruto), 0) > bruto)) {
        throw new Error('Este producto o juego tiene un descuento propio: quita primero el descuento.');
    }
    if (nueva === 0 && itemsDe(orden).length === 1 && orden.descuentos.length > 0) {
        throw new Error('Es el último producto o juego y la orden tiene descuentos: quita primero los descuentos.');
    }
    const despues = structuredClone(orden);
    APLICAR[op.tipo](despues, op.datos);
    const { total } = totalesDe(despues);
    if (total < orden.pagado) {
        throw new Error(`El total quedaría en ${textoBs(total)} y ya se cobraron ${textoBs(orden.pagado)}.`);
    }
}

export function quitar(ordenes, { mesaId, linea: ref, cantidad = 1 }) {
    const orden = ordenDeMesa(ordenes, mesaId);
    const linea = orden?.lineas.find((l) => mismaLinea(l.ref, ref));
    if (!linea) throw new Error('Ese producto o juego ya no está en la orden.');
    if (cantidad > linea.quitables) {
        throw new Error(`${nombreDeZona(linea.zona)} ya lo empezó: no se puede quitar.`);
    }
    const op = { tipo: 'QUITAR', orden: orden.ref, datos: { linea: ref, cantidad } };
    comprobarQueSePuedeBajar(orden, ref, linea.cantidad - cantidad, op);
    return [op];
}

export function liberarMesa(ordenes, { mesaId }) {
    const orden = ordenDeMesa(ordenes, mesaId);
    if (!orden) throw new Error('La mesa no tiene una orden.');
    if (orden.lineas.length > 0 || orden.personas > 0 || orden.pagado > 0 || orden.descuentos.length > 0) {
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

// Descuentos y cobro (#316). Un pago o un descuento que el servidor rechazaría no se registra: el dinero ya
// estaría en la caja y la orden, en conflicto.

function ordenConItems(ordenes, mesaId) {
    const orden = ordenDeMesa(ordenes, mesaId);
    if (!orden) throw new Error('La mesa no tiene una orden abierta.');
    if (itemsDe(orden).length === 0) throw new Error('La orden no tiene productos ni juegos.');
    return orden;
}

/**
 * Un descuento de toda la cuenta, o de un ítem (`item`: su ref). Las reglas de crearDescuento
 * (ordenService.js): si supera lo que queda por pagar lanza un error con `porConfirmar`, y se aplica al
 * volver con `confirmar` (#39).
 */
export function descontar(ordenes, { mesaId, tipo, valor, motivo, item = null, confirmar = false }, nuevoId) {
    const orden = ordenConItems(ordenes, mesaId);
    const uuid = nuevoId();
    const { cuerpo } = armarPedido({ ordenId: orden.ref, tipo, valor, motivo, clave: uuid });
    const nuevo = { monto: aCentavos(cuerpo.monto ?? 0), porcentaje: cuerpo.porcentaje ?? 0, item };
    if (nuevo.monto > MAXIMO_CENTAVOS) throw new Error('El monto es demasiado grande.');

    const antes = totalesDe(orden);
    if (item) {
        const linea = itemsDe(orden).find((l) => claveDeRef(l.ref) === claveDeRef(item));
        if (!linea) throw new Error('Ese producto o juego ya no está en la orden.');
        if (linea.pagadas > 0) throw new Error(`Ya se cobraron ${linea.pagadas} unidad(es) de este producto o juego.`);
        const { bruto, neto } = antes.lineas[claveDeRef(item)];
        const pide = nominal(nuevo, bruto);
        if (pide > neto) {
            throw new Error(
                `El descuento (${textoBs(pide)}) supera lo que le queda a ese producto o juego (${textoBs(neto)}).`
            );
        }
    }
    const { totalSinTope } = totalesDe(orden, [...orden.descuentos, nuevo]);
    if (totalSinTope < orden.pagado) {
        const falta = textoBs(antes.total - orden.pagado);
        if (orden.pagado > 0) {
            throw new Error(`El descuento supera lo que falta (${falta}) y ya se cobraron ${textoBs(orden.pagado)}.`);
        }
        if (!confirmar) {
            const mensaje = `El descuento supera lo que queda por pagar (${falta}): la orden quedaría en Bs 0.00.`;
            throw Object.assign(new Error(mensaje), { porConfirmar: true });
        }
    }
    const datos = {
        descuento: uuid,
        ...(item ? { item } : {}),
        ...(nuevo.monto > 0 ? { monto: aBs(nuevo.monto) } : { porcentaje: nuevo.porcentaje }),
        motivo: cuerpo.comentario
    };
    return [{ tipo: 'DESCONTAR', orden: orden.ref, datos }];
}

export function quitarDescuento(ordenes, { mesaId, descuento: ref }) {
    const orden = ordenDeMesa(ordenes, mesaId);
    const descuento = orden?.descuentos.find((d) => d.ref === ref);
    if (!descuento) throw new Error('El descuento ya no está en la orden.');
    if (descuento.esCanje) throw new Error('Es un canje de Dragomonedas: se quita con internet.');
    const item = descuento.item && itemsDe(orden).find((l) => claveDeRef(l.ref) === claveDeRef(descuento.item));
    if (item?.pagadas > 0)
        throw new Error(`Ya se cobraron ${item.pagadas} unidad(es) del producto o juego de este descuento.`);
    return [{ tipo: 'QUITAR_DESCUENTO', orden: orden.ref, datos: { descuento: ref } }];
}

/**
 * Lo que paga una persona (`pagos`: [{ tipo, monto }]); sin pagos, cerrar la cuenta. `falta` son los
 * centavos que mostraba la pantalla: si ya no son esos (otra pestaña, un doble clic), no se registra nada.
 */
export function cobrar(ordenes, { mesaId, pagos, falta: vista }, nuevoId) {
    const orden = ordenConItems(ordenes, mesaId);
    const { falta, seCierraSinPago } = cuentaDe(orden);
    if (falta !== vista) throw new Error('La cuenta cambió: revisa lo que falta y vuelve a confirmar.');
    if (pagos.length === 0) {
        if (!seCierraSinPago) throw new Error(`Falta cobrar ${textoBs(falta)}.`);
        return [{ tipo: 'CERRAR_SIN_PAGO', orden: orden.ref, datos: {} }];
    }
    if (pagos.some((pago) => montoEnCentavos(pago.monto) === null)) throw new Error('Hay un pago sin un monto válido.');
    const suma = sumaDePagos(pagos);
    if (suma > falta) throw new Error(`El pago (${textoBs(suma)}) supera lo que falta (${textoBs(falta)}).`);
    const datos = { cobro: nuevoId(), pagos, cierra: falta - suma <= TOLERANCIA_CENTAVOS };
    return [{ tipo: 'COBRAR', orden: orden.ref, datos }];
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
    const nuevo = {
        ordenes: { ...mapa.ordenes },
        lineas: { ...mapa.lineas },
        descuentos: { ...mapa.descuentos }
    };
    for (const op of operaciones) {
        if (op.estado !== 'APLICADA') continue;
        if (op.tipo === 'ABRIR_ORDEN' && op.orden_id) nuevo.ordenes[op.orden] = op.orden_id;
        if (op.tipo === 'DESCONTAR') Object.assign(nuevo.descuentos, op.ids);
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
    const descuentos = new Set(foto.ordenes.flatMap((o) => o.descuentos.map((d) => d.id)));
    for (const [uuid, id] of Object.entries(nuevo.ordenes)) if (!ordenes.has(id)) delete nuevo.ordenes[uuid];
    for (const [uuid, id] of Object.entries(nuevo.descuentos)) if (!descuentos.has(id)) delete nuevo.descuentos[uuid];
    for (const [uuid, l] of Object.entries(nuevo.lineas)) {
        if (!lineas.has(`${l.tipo}:${l.id}`)) delete nuevo.lineas[uuid];
    }
    return nuevo;
}
