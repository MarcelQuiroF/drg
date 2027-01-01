'use strict';

// Cuenta de una orden y cobro por persona (#36, RF-18, RF-20, RN-07, RN-14). UN SOLO flujo de cobro:
// antes convivían POST /ordenes/:id/finalizar (0.01 Bs de tolerancia, ignoraba los pagos parciales)
// y POST /pagos (0.50 Bs, aceptaba un QR mayor al total y cualquier tipo).
//
// - Un cobro es lo que paga UNA persona: una línea EFECTIVO, una QR o las dos (pago mixto). Puede
//   pagar todo lo que falta, un monto, o las unidades que consumió (cuenta por ítems).
// - Lo pagado nunca supera el total: el QR de más se rechaza (RN-14) y el efectivo de más es vuelto,
//   que calcula el POS y no se registra (RF-20).
// - La orden se cierra sola cuando lo que falta es ≤ 0.50 Bs (RN-07, utils/dinero.js).
//
// Bloqueos (siempre en este orden, como en todo el backend): jornada (FOR SHARE, el día tiene que
// estar abierto, #34) → orden (FOR UPDATE, #124) → mesa. Todo lo que se lee (pagos, ítems, unidades
// pagadas) se lee DESPUÉS de bloquear la orden y con la misma transacción: dos cobros a la vez de la
// misma orden quedan en fila y el segundo ve lo que pagó el primero.
const {
    Orden,
    Mesa,
    Cobro,
    CobroItem,
    ContenedorTransaccion,
    ContenedorProducto,
    ContenedorJuego,
    Producto,
    Juego,
    Empleado,
    sequelize
} = require('../models');
const {
    bloquearOrden,
    errorConEstado,
    descuentosDeOrden,
    descuentoDeTotal,
    lineasDeTotal
} = require('../utils/orderUtils');
const { calcularTotales, valorDeUnidades, claveDeLinea } = require('../utils/totales');
const { bloquearDiaAbierto } = require('../utils/jornada');
const { TOLERANCIA_CENTAVOS, aCentavos, aBs, textoBs, montoEnCentavos, aCobrarPorItems } = require('../utils/dinero');
const reloj = require('../utils/reloj');
const { leerClave, huellaDe, errorClaveUsada, conIdempotencia } = require('../utils/idempotencia');
const puntosService = require('./puntosService');

const TIPOS_DE_PAGO = ['EFECTIVO', 'QR'];

function errorConCodigo(status, mensaje, codigo, datos = {}) {
    const error = errorConEstado(status, mensaje);
    error.datos = { codigo, ...datos };
    return error;
}

// ---------------------------------------------------------------------------------------------
// Lectura de la cuenta
// ---------------------------------------------------------------------------------------------

// Lee todo lo que hace falta para cobrar: líneas de la orden con sus unidades pagadas y los cobros
// activos con sus pagos. Todo en centavos. Con transacción: se llama con la orden ya bloqueada.
// Las consultas van una detrás de otra: la transacción es una sola conexión (#498).
async function leerCuenta(orden, transaction) {
    const productos = await ContenedorProducto.findAll({
        where: { orden_id: orden.id },
        include: [{ model: Producto, attributes: ['nombre'], paranoid: false }],
        order: [['id', 'ASC']],
        transaction
    });
    const juegos = await ContenedorJuego.findAll({
        where: { orden_id: orden.id },
        include: [{ model: Juego, attributes: ['nombre'], paranoid: false }],
        order: [['id', 'ASC']],
        transaction
    });
    const descuentos = await descuentosDeOrden(orden.id, transaction);
    // Cobro es paranoid: los anulados no vienen. Sus pagos anulados tampoco (deletedAt).
    const cobros = await Cobro.findAll({
        where: { orden_id: orden.id },
        include: [
            { model: ContenedorTransaccion, as: 'pagos', attributes: ['id', 'tipo', 'cantidad'] },
            {
                model: CobroItem,
                as: 'items',
                attributes: ['contenedor_producto_id', 'contenedor_juego_id', 'cantidad']
            },
            { model: Empleado, as: 'registrador', attributes: ['id', 'nombre'], paranoid: false }
        ],
        // Los pagos de cada cobro, en el orden en que se registraron. Sin este orden, PostgreSQL los
        // devuelve como le convenga al plan de la consulta (cambió al agregar la clave única, #282)
        order: [
            ['fecha', 'ASC'],
            ['id', 'ASC'],
            [{ model: ContenedorTransaccion, as: 'pagos' }, 'id', 'ASC']
        ],
        transaction
    });

    const pagadasProducto = {};
    const pagadasJuego = {};
    let pagado = 0;
    const cobrosLeidos = cobros.map((c) => {
        const pagos = c.pagos.map((p) => ({ tipo: p.tipo, centavos: aCentavos(p.cantidad) }));
        const monto = pagos.reduce((s, p) => s + p.centavos, 0);
        pagado += monto;
        for (const it of c.items) {
            if (it.contenedor_producto_id) {
                pagadasProducto[it.contenedor_producto_id] =
                    (pagadasProducto[it.contenedor_producto_id] || 0) + it.cantidad;
            } else {
                pagadasJuego[it.contenedor_juego_id] = (pagadasJuego[it.contenedor_juego_id] || 0) + it.cantidad;
            }
        }
        return { cobro: c, pagos, monto };
    });

    // #248: el cálculo único (utils/totales.js) da el neto de cada línea (con su descuento propio) y lo
    // que descontó cada descuento. El total sigue siendo el que guardó la orden.
    const calculo = calcularTotales({
        lineas: lineasDeTotal(productos, juegos),
        descuentos: descuentos.map(descuentoDeTotal)
    });

    const linea = (item, pagadas, nombre, clave) => ({
        id: item.id,
        nombre,
        precio: aCentavos(item.precio_unitario),
        cantidad: item.cantidad,
        pagadas: pagadas[item.id] || 0,
        pendientes: Math.max(0, item.cantidad - (pagadas[item.id] || 0)),
        calculo: calculo.lineas[clave]
    });
    const lineasProducto = productos.map((p) =>
        linea(p, pagadasProducto, p.Producto?.nombre || 'Producto', claveDeLinea('producto', p.id))
    );
    // La entrada por persona (#231) es una línea de juegos sin juego: se muestra como "Entrada", con
    // una unidad por persona, y cada quien paga la suya como cualquier ítem
    const lineasJuego = juegos.map((j) => ({
        ...linea(
            j,
            pagadasJuego,
            j.tipo === 'ENTRADA' ? 'Entrada' : j.Juego?.nombre || 'Juego',
            claveDeLinea('juego', j.id)
        ),
        tipo: j.tipo
    }));

    const canjes = await puntosService.canjesDeDescuentos(
        descuentos.map((d) => d.id),
        transaction
    );
    const listaDescuentos = descuentos.map((d) => {
        const esMonto = parseFloat(d.monto) > 0;
        return {
            id: d.id,
            tipo: esMonto ? 'MONTO' : 'PORCENTAJE',
            valor: esMonto ? parseFloat(d.monto) : Number(d.porcentaje),
            motivo: d.comentario,
            item: d.contenedor_producto_id
                ? { tipo: 'producto', id: d.contenedor_producto_id }
                : d.contenedor_juego_id
                  ? { tipo: 'juego', id: d.contenedor_juego_id }
                  : null,
            descontado: calculo.descontado[d.id] ?? 0,
            // #251: si es un canje de Dragomonedas, el número y las monedas (el POS los muestra)
            canje: canjes.get(d.id) ?? null
        };
    });

    const total = aCentavos(orden.total);
    return {
        orden,
        // #382: cuánto vale una Dragomoneda y si esta orden las da y las acepta
        dragomonedas: await puntosService.reglasDeOrden(orden, transaction),
        productos: lineasProducto,
        juegos: lineasJuego,
        descuentos: listaDescuentos,
        cobros: cobrosLeidos,
        subtotal: calculo.subtotal,
        neto: calculo.neto,
        total,
        pagado,
        falta: total - pagado
    };
}

// Selección de la cuenta por ítems: { productos: Map(lineaId → unidades), juegos: Map }.
// Valida la forma (400); que las líneas sean de la orden y que haya unidades pendientes se valida
// con la cuenta (seleccionValida).
function normalizarSeleccion({ productos, juegos } = {}) {
    const leer = (lista, nombre) => {
        const mapa = new Map();
        if (lista === undefined || lista === null) return mapa;
        if (!Array.isArray(lista)) throw errorConEstado(400, `"${nombre}" tiene que ser una lista.`);
        for (const elegido of lista) {
            const id = Number(elegido?.id);
            const cantidad = Number(elegido?.cantidad);
            if (!Number.isSafeInteger(id) || id <= 0)
                throw errorConEstado(400, `Hay una línea de "${nombre}" sin un id válido.`);
            if (!Number.isSafeInteger(cantidad) || cantidad <= 0) {
                throw errorConEstado(
                    400,
                    'La cantidad de cada producto o juego tiene que ser un número entero mayor a 0.'
                );
            }
            if (mapa.has(id)) throw errorConEstado(400, `La línea ${id} está repetida en "${nombre}".`);
            mapa.set(id, cantidad);
        }
        return mapa;
    };
    return { productos: leer(productos, 'productos'), juegos: leer(juegos, 'juegos') };
}

// "31:1,32:2" (GET /ordenes/:id/cuenta?productos=31:1,32:2&juegos=7:1) → [{ id: 31, cantidad: 1 }, …]
function seleccionDeTexto(texto) {
    if (texto === undefined) return undefined;
    if (typeof texto !== 'string') throw errorConEstado(400, 'La selección se escribe como id:cantidad,id:cantidad.');
    if (texto.trim() === '') return [];
    return texto.split(',').map((par) => {
        const [id, cantidad] = par.split(':');
        return { id, cantidad: cantidad === undefined ? 1 : cantidad };
    });
}

const seleccionVacia = (sel) => sel.productos.size === 0 && sel.juegos.size === 0;

// Cuánto paga la selección (centavos), después de comprobar que las líneas son de la orden (400) y
// que tienen esas unidades sin pagar (409 ITEM_YA_PAGADO).
function aCobrarDeSeleccion(cuenta, sel) {
    let valor = 0;
    const revisar = (mapa, lineas, tipo) => {
        for (const [id, cantidad] of mapa) {
            const linea = lineas.find((l) => l.id === id);
            if (!linea) throw errorConEstado(400, `El ${tipo} ${id} no es de esta orden.`);
            if (cantidad > linea.pendientes) {
                throw errorConCodigo(
                    409,
                    `${linea.nombre}: quedan ${linea.pendientes} unidad(es) sin pagar y se eligieron ${cantidad}.`,
                    'ITEM_YA_PAGADO',
                    { linea: id, pendientes: linea.pendientes }
                );
            }
            // #248: lo que valen esas unidades con el descuento propio de su línea (repartido entre todas)
            valor += valorDeUnidades(linea.calculo, linea.cantidad, cantidad);
        }
    };
    revisar(sel.productos, cuenta.productos, 'producto');
    revisar(sel.juegos, cuenta.juegos, 'juego');

    const todasLasPendientes = [
        ...cuenta.productos.map((l) => [l, sel.productos]),
        ...cuenta.juegos.map((l) => [l, sel.juegos])
    ].every(([l, mapa]) => l.pendientes === (mapa.get(l.id) || 0));

    // P-02 proporcional sobre el NETO (D2): cada unidad paga su neto × total ÷ subtotal neto. Sin
    // descuentos por ítem, el neto es el subtotal y el resultado es el de antes.
    return aCobrarPorItems({
        valor,
        subtotal: cuenta.neto,
        total: cuenta.total,
        falta: cuenta.falta,
        todasLasPendientes
    });
}

function estadoDe(cuenta) {
    if (cuenta.orden.finalizado) return 'COBRADA';
    return cuenta.cobros.length > 0 ? 'PARCIAL' : 'ABIERTA';
}

function cobroComoJSON({ cobro, pagos, monto }) {
    return {
        id: cobro.id,
        fecha: cobro.fecha,
        monto: aBs(monto),
        pagos: pagos.map((p) => ({ tipo: p.tipo, monto: aBs(p.centavos) })),
        productos: cobro.items
            .filter((i) => i.contenedor_producto_id)
            .map((i) => ({ id: i.contenedor_producto_id, cantidad: i.cantidad })),
        juegos: cobro.items
            .filter((i) => i.contenedor_juego_id)
            .map((i) => ({ id: i.contenedor_juego_id, cantidad: i.cantidad })),
        registrado_por: cobro.registrador ? { id: cobro.registrador.id, nombre: cobro.registrador.nombre } : null
    };
}

function cuentaComoJSON(cuenta) {
    const linea = (l) => ({
        id: l.id,
        nombre: l.nombre,
        ...(l.tipo ? { tipo: l.tipo } : {}),
        precio_unitario: aBs(l.precio),
        cantidad: l.cantidad,
        pagadas: l.pagadas,
        pendientes: l.pendientes,
        // #248: el descuento propio de la línea, en Bs. Solo en las líneas que lo tienen: así la cuenta de
        // una orden sin descuentos por ítem es la misma de antes
        ...(l.calculo?.descuento > 0 ? { descuento: aBs(l.calculo.descuento) } : {})
    });
    return {
        orden_id: cuenta.orden.id,
        mesa_id: cuenta.orden.mesa_id,
        estado: estadoDe(cuenta),
        subtotal: aBs(cuenta.subtotal),
        descuentos: aBs(Math.max(0, cuenta.subtotal - cuenta.total)),
        // #248: cada descuento vigente, general (item: null) o de una línea, con los Bs que descontó
        lista_descuentos: cuenta.descuentos.map((d) => ({ ...d, descontado: aBs(d.descontado) })),
        total: aBs(cuenta.total),
        pagado: aBs(cuenta.pagado),
        falta: aBs(Math.max(0, cuenta.falta)),
        tolerancia: aBs(TOLERANCIA_CENTAVOS),
        cobrada_en: cuenta.orden.cobrada_en,
        // #382: el diálogo de descuento muestra los Bs del canje, y el cobro solo ofrece dar monedas si se puede.
        // #438: y dice cuántas como máximo por número, antes de que el servidor rechace una de más
        dragomonedas: {
            permitidas: cuenta.dragomonedas.permitidas,
            valor_bs: aBs(cuenta.dragomonedas.valor),
            max_por_numero: cuenta.dragomonedas.maxPorNumero
        },
        productos: cuenta.productos.map(linea),
        juegos: cuenta.juegos.map(linea),
        cobros: cuenta.cobros.map(cobroComoJSON)
    };
}

// GET /ordenes/:id/cuenta. Solo lee: con ?productos=…&juegos=… agrega lo que pagaría esa selección
// (seleccion.a_cobrar). El POS lo pide cada vez que cambia la selección: el único que calcula
// dinero es el servidor (P10).
async function estadoDeCuenta(ordenId, query = {}) {
    const sel = normalizarSeleccion({
        productos: seleccionDeTexto(query.productos),
        juegos: seleccionDeTexto(query.juegos)
    });
    return sequelize.transaction(async (t) => {
        const orden = await Orden.findByPk(ordenId, { transaction: t });
        if (!orden) throw errorConEstado(404, 'La orden no existe.');
        const cuenta = await leerCuenta(orden, t);
        const respuesta = cuentaComoJSON(cuenta);
        if (!seleccionVacia(sel)) respuesta.seleccion = { a_cobrar: aBs(aCobrarDeSeleccion(cuenta, sel)) };
        return respuesta;
    });
}

// ---------------------------------------------------------------------------------------------
// Registrar un cobro
// ---------------------------------------------------------------------------------------------

// Valida la lista de pagos (400): QR y/o EFECTIVO, uno de cada tipo como máximo, montos > 0 con
// hasta 2 decimales. Devuelve [{ tipo, centavos }].
function normalizarPagos(pagos) {
    if (!Array.isArray(pagos))
        throw errorConEstado(400, '"pagos" tiene que ser una lista (puede ir vacía para cerrar sin pago).');
    const vistos = new Set();
    return pagos.map((pago) => {
        const tipo = String(pago?.tipo ?? '').toUpperCase();
        if (!TIPOS_DE_PAGO.includes(tipo)) {
            throw errorConEstado(
                400,
                `Tipo de pago inválido: "${pago?.tipo ?? ''}". Use ${TIPOS_DE_PAGO.join(' o ')}.`
            );
        }
        if (vistos.has(tipo)) throw errorConEstado(400, `Hay dos pagos ${tipo}: mande uno solo por tipo.`);
        vistos.add(tipo);
        const centavos = montoEnCentavos(pago?.monto);
        if (centavos === null) {
            throw errorConEstado(400, 'Cada pago tiene que tener un monto mayor a 0, con hasta 2 decimales.');
        }
        return { tipo, centavos };
    });
}

// La suma de los pagos supera lo que corresponde: 409. Con un QR de más, el mensaje de RN-14 (el QR
// no se puede "dar vuelto": se devuelve aparte y se registra solo lo que corresponde).
function errorPagoSupera(pagos, suma, aCobrar, falta) {
    const qr = pagos.find((p) => p.tipo === 'QR');
    const mensaje =
        qr && qr.centavos > aCobrar
            ? `El QR (${textoBs(qr.centavos)}) supera lo que corresponde cobrar (${textoBs(aCobrar)}): ` +
              `devuelve ${textoBs(qr.centavos - aCobrar)} aparte y registra QR ${textoBs(aCobrar)} (RN-14).`
            : `El pago (${textoBs(suma)}) supera lo que corresponde cobrar (${textoBs(aCobrar)}). ` +
              'Registra solo lo que corresponde: el efectivo de más es vuelto.';
    return errorConCodigo(409, mensaje, 'PAGO_SUPERA', { a_cobrar: aBs(aCobrar), falta: aBs(Math.max(0, falta)) });
}

// liberarMesa = false (#288): una orden abierta y cobrada entera sin internet nunca ocupó su mesa
// (ADR-016, decisión 9); al cerrarla no se libera la mesa, que puede tener ahora otra orden.
async function cerrarOrden(orden, fecha, t, { liberarMesa = true } = {}) {
    await orden.update({ finalizado: true, cobrada_en: fecha }, { transaction: t });
    if (liberarMesa) await Mesa.update({ estado: 0 }, { where: { id: orden.mesa_id }, transaction: t });
}

/**
 * POST /ordenes/:id/cobros. Registra lo que paga una persona, o cierra sin pago (`pagos: []`).
 * @param {number|string} ordenId
 * @param {{ pagos: Array, productos?: Array, juegos?: Array }} datos
 * @param {number} empleadoId  quién registra el cobro (la sesión)
 * @returns {{ cobro: object|null, cuenta: object, vuelto?: number }}
 */
async function registrarCobro(ordenId, datos = {}, empleadoId) {
    const pagos = normalizarPagos(datos.pagos);
    const sel = normalizarSeleccion(datos);
    const porItems = !seleccionVacia(sel);
    if (porItems && pagos.length === 0)
        throw errorConEstado(400, 'Para cobrar lo que consumió la persona falta el detalle de los pagos.');

    // #282 (ADR-016, decisión 14): con `clave`, un reintento (respuesta perdida, doble clic) responde el
    // cobro de la primera vez, con `repetido: true`, y no cobra dos veces. La misma clave con otros
    // pagos, otros ítems, otra orden u otra persona es 409 CLAVE_USADA.
    const clave = leerClave(datos.clave, 'del cobro');
    if (clave && pagos.length === 0) {
        throw errorConEstado(
            400,
            'Cerrar sin pago no lleva clave: no registra dinero y un reintento encuentra la orden ya cerrada.'
        );
    }
    const huella = clave ? huellaDe(contenidoDelCobro(ordenId, pagos, sel)) : null;
    const revisar = (t) => buscarCobroRepetido(clave, huella, empleadoId, t);

    return conIdempotencia({
        clave,
        restriccion: 'cobro_clave_unica',
        revisar,
        trabajo: (t) => cobrar(ordenId, { pagos, sel, porItems, empleadoId, clave, huella, revisar }, t)
    });
}

// Lo que identifica un cobro, en un orden fijo: dos reintentos con lo mismo dan la misma huella aunque
// los pagos o los ítems lleguen en otro orden
function contenidoDelCobro(ordenId, pagos, sel) {
    const porId = (mapa) => [...mapa].sort(([a], [b]) => a - b);
    return {
        orden: Number(ordenId),
        pagos: [...pagos].sort((a, b) => a.tipo.localeCompare(b.tipo)).map((p) => [p.tipo, p.centavos]),
        productos: porId(sel.productos),
        juegos: porId(sel.juegos)
    };
}

// Si la clave ya registró un cobro: con lo mismo y la misma persona es un reintento (devuelve ese cobro y
// la cuenta como está ahora, aunque después se haya anulado o cerrado el día); con otra cosa, 409.
async function buscarCobroRepetido(clave, huella, empleadoId, transaction) {
    const cobro = await Cobro.findOne({
        where: { clave },
        include: [
            // Si el cobro se anuló, sus pagos también (borrado lógico): se leen igual
            { model: ContenedorTransaccion, as: 'pagos', attributes: ['id', 'tipo', 'cantidad'], paranoid: false },
            {
                model: CobroItem,
                as: 'items',
                attributes: ['contenedor_producto_id', 'contenedor_juego_id', 'cantidad']
            },
            { model: Empleado, as: 'registrador', attributes: ['id', 'nombre'], paranoid: false }
        ],
        order: [[{ model: ContenedorTransaccion, as: 'pagos' }, 'id', 'ASC']],
        paranoid: false,
        transaction
    });
    if (!cobro) return null;
    if (cobro.huella !== huella || cobro.registrado_por !== (empleadoId ?? null)) {
        throw errorCobroClaveUsada();
    }
    const pagos = cobro.pagos.map((p) => ({ tipo: p.tipo, centavos: aCentavos(p.cantidad) }));
    const monto = pagos.reduce((suma, p) => suma + p.centavos, 0);
    const orden = await Orden.findByPk(cobro.orden_id, { paranoid: false, transaction });
    return {
        cobro: { ...cobroComoJSON({ cobro, pagos, monto }), ...(cobro.deletedAt ? { anulado: true } : {}) },
        cuenta: cuentaComoJSON(await leerCuenta(orden, transaction)),
        repetido: true
    };
}

const errorCobroClaveUsada = () =>
    errorClaveUsada('Esa clave ya se usó para otro cobro: revisa la cuenta antes de volver a cobrar.');

async function cobrar(ordenId, { pagos, sel, porItems, empleadoId, clave, huella, revisar }, t) {
    await bloquearDiaAbierto(t);
    // La orden se bloquea aunque esté cobrada: si el original la cerró mientras este reintento
    // esperaba el bloqueo, se responde como reintento y no "la orden ya está cobrada" (#282)
    const orden = await bloquearOrden(ordenId, t, { abierta: false });
    if (clave) {
        const repetido = await revisar(t);
        if (repetido) return repetido;
    }
    return cobrarOrdenBloqueada(orden, { pagos, sel, porItems, empleadoId, clave, huella }, t);
}

/**
 * El cobro en sí, con el día y la orden ya bloqueados por quien llama. Lo usan POST /ordenes/:id/cobros
 * y la subida de la cola del modo sin internet (#288), que pasa la hora en que pasó el cobro (`fecha`,
 * ADR-016 decisión 4) y si al cerrar se libera la mesa (`liberarMesa`, decisión 9).
 */
async function cobrarOrdenBloqueada(
    orden,
    {
        pagos,
        sel = normalizarSeleccion(),
        porItems = false,
        empleadoId,
        clave = null,
        huella = null,
        fecha,
        liberarMesa
    },
    t
) {
    if (orden.finalizado) throw errorConEstado(409, 'La orden ya está cobrada y no se puede modificar.');
    const cuenta = await leerCuenta(orden, t);
    fecha = fecha ?? reloj.ahora();

    // Cerrar sin pago: descuento del 100 %, o un descuento que dejó lo que falta dentro de la
    // tolerancia. Un descuento nunca cierra la orden solo (liberaría la mesa con el grupo jugando).
    if (pagos.length === 0) {
        if (cuenta.productos.length + cuenta.juegos.length === 0) {
            throw errorConCodigo(409, 'La orden está vacía: bórrala en lugar de cobrarla.', 'ORDEN_VACIA');
        }
        if (cuenta.falta > TOLERANCIA_CENTAVOS) {
            throw errorConCodigo(
                400,
                `Falta cobrar ${textoBs(cuenta.falta)}: falta el detalle de los pagos (QR y/o EFECTIVO).`,
                'FALTA_PAGAR',
                { falta: aBs(cuenta.falta) }
            );
        }
        await cerrarOrden(orden, fecha, t, { liberarMesa });
        return { cobro: null, cuenta: cuentaComoJSON(await leerCuenta(orden, t)), repetido: false };
    }

    const aCobrar = porItems ? aCobrarDeSeleccion(cuenta, sel) : Math.max(0, cuenta.falta);
    const suma = pagos.reduce((s, p) => s + p.centavos, 0);
    if (suma > aCobrar) throw errorPagoSupera(pagos, suma, aCobrar, cuenta.falta);
    // Por ítems se acepta pagar hasta 0.50 menos (los centavos quedan para el siguiente)
    if (porItems && suma < aCobrar - TOLERANCIA_CENTAVOS) {
        throw errorConCodigo(
            409,
            `Faltan ${textoBs(aCobrar - suma)}: lo elegido suma ${textoBs(aCobrar)}.`,
            'PAGO_INSUFICIENTE',
            { a_cobrar: aBs(aCobrar), falta: aBs(Math.max(0, cuenta.falta)) }
        );
    }

    const cobro = await Cobro.create(
        { orden_id: orden.id, fecha, registrado_por: empleadoId ?? null, clave, huella },
        { transaction: t }
    );
    for (const pago of pagos) {
        await ContenedorTransaccion.create(
            {
                orden_id: orden.id,
                cobro_id: cobro.id,
                fecha,
                tipo: pago.tipo,
                cantidad: aBs(pago.centavos).toFixed(2),
                activo: true
            },
            { transaction: t }
        );
    }
    const unidades = [
        ...[...sel.productos].map(([id, cantidad]) => ({
            cobro_id: cobro.id,
            contenedor_producto_id: id,
            cantidad
        })),
        ...[...sel.juegos].map(([id, cantidad]) => ({ cobro_id: cobro.id, contenedor_juego_id: id, cantidad }))
    ];
    if (unidades.length > 0) await CobroItem.bulkCreate(unidades, { transaction: t });

    // Cierre automático: lo que falta quedó dentro de la tolerancia (RN-07)
    if (cuenta.total - (cuenta.pagado + suma) <= TOLERANCIA_CENTAVOS) {
        await cerrarOrden(orden, fecha, t, { liberarMesa });
    }

    const nueva = await leerCuenta(orden, t);
    const registrado = nueva.cobros.find((c) => c.cobro.id === cobro.id);
    return { cobro: cobroComoJSON(registrado), cuenta: cuentaComoJSON(nueva), repetido: false };
}

// ---------------------------------------------------------------------------------------------
// Anular un cobro
// ---------------------------------------------------------------------------------------------

/**
 * DELETE /ordenes/:id/cobros/:cobroId. Anula el cobro y sus líneas de pago (borrado lógico, con
 * quién lo anuló), y libera sus unidades. Si la orden estaba cobrada y ahora falta más de 0.50, se
 * reabre y la mesa vuelve a ocupada.
 * - Solo cobros del día abierto (⚠ valor de prueba, decisión 2): el resumen de un día cerrado está
 *   congelado; un cobro de un día cerrado se corrige reabriendo ese día (#35).
 * - Revierte las Dragomonedas que se dieron por el cobro (#164), en la misma transacción.
 * - Bloquea también la mesa ANTES de contar sus órdenes abiertas: si no, entre contar y reabrir se
 *   puede colar un crearOrden en la misma mesa (el mismo check-then-act de #45) y quedarían dos
 *   órdenes abiertas. crearOrden bloquea la misma mesa, así que uno espera al otro.
 */
async function anularCobro(ordenId, cobroId, empleadoId) {
    const idCobro = Number(cobroId);
    if (!Number.isSafeInteger(idCobro) || idCobro <= 0) throw errorConEstado(400, 'El id del cobro no es válido.');

    return sequelize.transaction(async (t) => {
        const jornada = await bloquearDiaAbierto(t);
        const orden = await bloquearOrden(ordenId, t, { abierta: false });
        const mesa = await Mesa.findByPk(orden.mesa_id, { transaction: t, lock: t.LOCK.UPDATE, paranoid: false });

        const cobro = await Cobro.findOne({ where: { id: idCobro, orden_id: orden.id }, transaction: t });
        if (!cobro) throw errorConEstado(404, 'El cobro no existe en esta orden o ya está anulado.');
        if (new Date(cobro.fecha) < new Date(jornada.abierta_en)) {
            throw errorConCodigo(
                409,
                'El cobro es de un día ya cerrado: para corregirlo, el administrador reabre ese día.',
                'COBRO_DE_DIA_CERRADO'
            );
        }

        const cuenta = await leerCuenta(orden, t);
        const delCobro = cuenta.cobros.find((c) => c.cobro.id === cobro.id);
        const faltaDespues = cuenta.falta + (delCobro ? delCobro.monto : 0);

        if (orden.finalizado && faltaDespues > TOLERANCIA_CENTAVOS) {
            const abiertas = await Orden.count({
                where: { mesa_id: orden.mesa_id, finalizado: false },
                transaction: t
            });
            if (!mesa || mesa.deletedAt || abiertas > 0 || mesa.estado === 1) {
                throw errorConCodigo(
                    409,
                    'La mesa ya tiene otra orden abierta: no se puede reabrir esta orden. Cobra o mueve la otra primero.',
                    'MESA_OCUPADA'
                );
            }
            await orden.update({ finalizado: false, cobrada_en: null }, { transaction: t });
            await mesa.update({ estado: 1 }, { transaction: t });
        }

        // Dragomonedas del cobro (#164): se revierten en esta misma transacción, después de los bloqueos
        // de arriba (bloquea sus clientes: jornada → orden → mesa → clientes). No falla por el saldo.
        await puntosService.revertirDeCobro(cobro.id, empleadoId, t);

        await ContenedorTransaccion.destroy({ where: { cobro_id: cobro.id }, transaction: t });
        await cobro.update({ anulado_por: empleadoId ?? null }, { transaction: t });
        await cobro.destroy({ transaction: t });

        return cuentaComoJSON(await leerCuenta(orden, t));
    });
}

module.exports = {
    estadoDeCuenta,
    registrarCobro,
    anularCobro,
    cobrarOrdenBloqueada,
    normalizarPagos,
    contenidoDelCobro
};
