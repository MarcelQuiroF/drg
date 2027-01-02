'use strict';

// Las operaciones de la cola del modo sin internet (#288, ADR-016, anexo): cómo se valida cada una al
// llegar y cómo se aplica. La orquestación (lotes, idempotencia, transacción por orden, conflictos) está
// en loteSinConexionService.js.
//
// Cada operación se aplica con las reglas de siempre, reutilizando los servicios con la transacción y
// la hora de afuera (decisión 9). Las diferencias, solo aquí:
// - la hora es la de la operación (`hora`, ya acotada al día), no la del servidor;
// - el precio de cada línea es el de la foto (el que se le dijo al cliente), con un aviso si no
//   coincide con el catálogo de ahora;
// - lo registrado queda a nombre de quien tenía la sesión en la caja (`ctx.sesion`);
// - una orden abierta sin internet no ocupa su mesa mientras se aplica (`ctx.ocupaMesa`): si al final
//   quedó abierta, la ocupa entonces (lo decide el orquestador);
// - lo pedido entra como entregado (decisión 10): cocina y cafetería lo trabajaron con el papel.
//
// Un error 4xx de una regla (409 mesa ocupada, pago que supera, ítem en preparación...) no corta el
// lote: el orquestador lo convierte en conflicto de esa orden. Aquí se lanzan `Conflicto` para los
// casos propios del modo, con su código.

const crypto = require('crypto');
const { Op, QueryTypes } = require('sequelize');
const {
    Orden,
    Mesa,
    Producto,
    Juego,
    Pedido,
    Impresion,
    ContenedorProducto,
    ContenedorJuego,
    Descuento,
    OrdenDescuento,
    Cobro,
    OperacionSinConexion,
    sequelize
} = require('../models');
const {
    actualizarTotalOrden,
    comprobarUnidadesPagadas,
    comprobarDescuentosDeLinea,
    nombreArea,
    comprobarQueSePuedeQuitar,
    unidadesEmpezadas,
    contarCobros
} = require('../utils/orderUtils');
const { aCentavos, aBs, montoEnCentavos } = require('../utils/dinero');
const { leerComentario } = require('../utils/comentario');
const { horaLocalDe } = require('../utils/fechas');
const { huellaDe } = require('../utils/idempotencia');
const ordenService = require('./ordenService');
const impresionService = require('./impresionService');
const { normalizarZona, ZONAS_PRODUCTO } = require('../config/zonasProducto');
const cuentaService = require('./cuentaService');
const entradaService = require('./entradaService');
const puntosService = require('./puntosService');
const { MAX_LINEAS } = require('./pedidoService');
const { MAX_UNIDADES } = require('../utils/cantidad');

const TIPOS = Object.freeze([
    'ABRIR_ORDEN',
    'PEDIR',
    'PRESTAR_JUEGO',
    'ENTRADA',
    'QUITAR',
    'IMPRIMIR',
    'DESCONTAR',
    'QUITAR_DESCUENTO',
    'COBRAR',
    'CERRAR_SIN_PAGO',
    'LIBERAR_MESA'
]);

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Un hecho que no se puede aplicar: queda como conflicto con este código (decisión 11)
class Conflicto extends Error {
    constructor(codigo, mensaje, datos = {}) {
        super(mensaje);
        this.codigo = codigo;
        this.datos = datos;
    }
}

// ---------------------------------------------------------------------------------------------
// Validación (400 para el lote entero: un lote mal formado no se aplica en parte)
// ---------------------------------------------------------------------------------------------

function errorDeLote(mensaje, posicion) {
    const error = new Error(posicion === undefined ? mensaje : `Operación ${posicion + 1}: ${mensaje}`);
    error.status = 400;
    error.datos = { codigo: 'LOTE_INVALIDO', ...(posicion === undefined ? {} : { operacion: posicion }) };
    return error;
}

const esObjeto = (valor) => valor !== null && typeof valor === 'object' && !Array.isArray(valor);
const esId = (valor) => Number.isSafeInteger(valor) && valor > 0;

function uuid(valor, campo, p) {
    if (typeof valor !== 'string' || !UUID.test(valor)) throw errorDeLote(`"${campo}" tiene que ser un UUID.`, p);
    return valor.toLowerCase();
}

function id(valor, campo, p) {
    if (!esId(valor)) throw errorDeLote(`"${campo}" tiene que ser un id (entero mayor a 0).`, p);
    return valor;
}

function entero(valor, campo, minimo, maximo, p) {
    if (!Number.isInteger(valor) || valor < minimo || valor > maximo) {
        throw errorDeLote(`"${campo}" tiene que ser un entero de ${minimo} a ${maximo}.`, p);
    }
    return valor;
}

// Lo que cabe en las columnas de dinero (numeric(10,2)): un precio mayor la base lo rechaza
const MAXIMO_CENTAVOS = 9_999_999_999;

// Precio de la foto: 0 o más, con hasta 2 decimales. Devuelve centavos.
function precio(valor, campo, p) {
    const centavos = valor === 0 || valor === '0' ? 0 : montoEnCentavos(valor);
    if (centavos === null || centavos > MAXIMO_CENTAVOS) {
        throw errorDeLote(`"${campo}" tiene que ser un monto de 0 o más, con hasta 2 decimales.`, p);
    }
    return centavos;
}

function comentario(valor, p) {
    try {
        return leerComentario(valor);
    } catch (error) {
        throw errorDeLote(error.message, p);
    }
}

// La orden de una operación: el id del servidor (estaba en la foto) o el UUID de una orden abierta sin
// internet. Devuelve { orden, ordenRef } con ordenRef como texto (la columna orden_ref).
function leerOrden(valor, p) {
    if (esId(valor)) return { orden: valor, ordenRef: String(valor) };
    if (typeof valor === 'string' && UUID.test(valor)) {
        const ref = valor.toLowerCase();
        return { orden: ref, ordenRef: ref };
    }
    throw errorDeLote('"orden" tiene que ser el id de una orden o el UUID de una orden abierta sin internet.', p);
}

// Una línea de la orden: { tipo: 'producto' | 'juego', id } si ya existía en la foto, o { tipo, uuid } si
// se creó sin internet. Con `conEntrada`, también { tipo: 'entrada' } (la línea de la entrada de la orden).
function leerLinea(valor, campo, p, { conEntrada = false } = {}) {
    if (!esObjeto(valor)) throw errorDeLote(`"${campo}" tiene que ser un objeto { tipo, id } o { tipo, uuid }.`, p);
    if (conEntrada && valor.tipo === 'entrada') return { tipo: 'entrada' };
    if (valor.tipo !== 'producto' && valor.tipo !== 'juego') {
        throw errorDeLote(`"${campo}.tipo" tiene que ser "producto" o "juego"${conEntrada ? ' o "entrada"' : ''}.`, p);
    }
    if (valor.uuid !== undefined) return { tipo: valor.tipo, uuid: uuid(valor.uuid, `${campo}.uuid`, p) };
    return { tipo: valor.tipo, id: id(valor.id, `${campo}.id`, p) };
}

const LECTORES = {
    ABRIR_ORDEN(d, p) {
        const modo = d.modo_juegos;
        if (!Object.values(entradaService.MODOS).includes(modo)) {
            throw errorDeLote('"modo_juegos" tiene que ser TAMANO o ENTRADA (el de la foto).', p);
        }
        const conPrecio = d.precio_entrada !== undefined && d.precio_entrada !== null;
        if (modo === 'ENTRADA' && !conPrecio) throw errorDeLote('Falta "precio_entrada" (el de la foto).', p);
        return {
            mesa_id: id(d.mesa_id, 'mesa_id', p),
            modo_juegos: modo,
            precio_entrada: modo === 'ENTRADA' ? precio(d.precio_entrada, 'precio_entrada', p) : null
        };
    },
    PEDIR(d, p) {
        if (!Array.isArray(d.lineas) || d.lineas.length === 0 || d.lineas.length > MAX_LINEAS) {
            throw errorDeLote(`"lineas" tiene que tener de 1 a ${MAX_LINEAS} líneas.`, p);
        }
        return {
            pedido: uuid(d.pedido, 'pedido', p),
            lineas: d.lineas.map((l, i) => {
                if (!esObjeto(l)) throw errorDeLote(`la línea ${i + 1} tiene que ser un objeto.`, p);
                return {
                    uuid: uuid(l.uuid, `lineas[${i}].uuid`, p),
                    producto_id: id(l.producto_id, `lineas[${i}].producto_id`, p),
                    cantidad: entero(l.cantidad, `lineas[${i}].cantidad`, 1, MAX_UNIDADES, p),
                    precio: precio(l.precio, `lineas[${i}].precio`, p),
                    comentario: comentario(l.comentario, p)
                };
            })
        };
    },
    PRESTAR_JUEGO(d, p) {
        return {
            linea: uuid(d.linea, 'linea', p),
            juego_id: id(d.juego_id, 'juego_id', p),
            cantidad: d.cantidad === undefined ? 1 : entero(d.cantidad, 'cantidad', 1, MAX_UNIDADES, p),
            precio: precio(d.precio, 'precio', p),
            comentario: comentario(d.comentario, p)
        };
    },
    ENTRADA(d, p) {
        return { personas: entero(d.personas, 'personas', 0, entradaService.MAXIMO_PERSONAS, p) };
    },
    QUITAR(d, p) {
        return {
            linea: leerLinea(d.linea, 'linea', p),
            cantidad: entero(d.cantidad, 'cantidad', 1, 2_147_483_647, p)
        };
    },
    IMPRIMIR(d, p) {
        if (typeof d.zona !== 'string' || d.zona.trim() === '' || d.zona.length > 20) {
            throw errorDeLote('"zona" tiene que ser un texto de hasta 20 caracteres.', p);
        }
        if (!Array.isArray(d.lineas) || d.lineas.length > 100) {
            throw errorDeLote('"lineas" tiene que ser una lista de hasta 100 líneas.', p);
        }
        return {
            zona: d.zona.trim(),
            lineas: d.lineas.map((l, i) => ({
                linea: leerLinea(l?.linea, `lineas[${i}].linea`, p),
                cantidad: entero(l?.cantidad, `lineas[${i}].cantidad`, 1, 2_147_483_647, p)
            }))
        };
    },
    DESCONTAR(d, p) {
        let leido;
        try {
            leido = ordenService.leerDescuento({ comentario: d.motivo, porcentaje: d.porcentaje, monto: d.monto });
        } catch (error) {
            throw errorDeLote(error.message, p);
        }
        return {
            descuento: uuid(d.descuento, 'descuento', p),
            item: d.item === undefined || d.item === null ? null : leerLinea(d.item, 'item', p, { conEntrada: true }),
            motivo: leido.motivo,
            ...leido.valor
        };
    },
    QUITAR_DESCUENTO(d, p) {
        if (esId(d.descuento)) return { descuento: d.descuento };
        return { descuento: uuid(d.descuento, 'descuento', p) };
    },
    COBRAR(d, p) {
        let pagos;
        try {
            pagos = cuentaService.normalizarPagos(d.pagos);
        } catch (error) {
            throw errorDeLote(error.message, p);
        }
        if (pagos.length === 0)
            throw errorDeLote('un cobro lleva al menos un pago (para cerrar sin pago, CERRAR_SIN_PAGO).', p);
        if (d.cierra !== undefined && typeof d.cierra !== 'boolean')
            throw errorDeLote('"cierra" tiene que ser true o false.', p);
        return { cobro: uuid(d.cobro, 'cobro', p), pagos, cierra: d.cierra === true };
    },
    CERRAR_SIN_PAGO: () => ({}),
    LIBERAR_MESA: () => ({})
};

// Valida una operación y devuelve su forma normalizada, con la huella de su contenido: la misma operación
// mandada otra vez (aunque cambie el orden de las claves o "10" por 10) tiene la misma huella.
function leerOperacion(op, posicion) {
    if (!esObjeto(op)) throw errorDeLote('cada operación tiene que ser un objeto.', posicion);
    const clave = uuid(op.clave, 'clave', posicion);
    if (!TIPOS.includes(op.tipo)) throw errorDeLote(`tipo desconocido: "${op.tipo}".`, posicion);
    const { orden, ordenRef } = leerOrden(op.orden, posicion);
    const ocurrio = typeof op.ocurrio_en === 'string' ? new Date(op.ocurrio_en) : null;
    if (!ocurrio || Number.isNaN(ocurrio.getTime())) {
        throw errorDeLote('"ocurrio_en" tiene que ser una fecha y hora ISO 8601.', posicion);
    }
    if (op.tipo === 'ABRIR_ORDEN' && typeof orden !== 'string') {
        throw errorDeLote('ABRIR_ORDEN lleva como "orden" el UUID de la orden nueva.', posicion);
    }
    const datos = LECTORES[op.tipo](esObjeto(op.datos) ? op.datos : {}, posicion);
    const ocurrio_en = ocurrio.toISOString();
    const huella = crypto
        .createHash('sha256')
        .update(JSON.stringify([op.tipo, ordenRef, ocurrio_en, datos]))
        .digest('hex');
    return { clave, tipo: op.tipo, orden, ordenRef, ocurrio_en, datos, huella, posicion };
}

// ---------------------------------------------------------------------------------------------
// Aplicación. `ctx` es el estado del grupo (una orden) dentro de su transacción:
//   { t, sesion, orden, mesa, ocupaMesa, creadaEnGrupo, enOtraOrden, abrir, borrada, ids: Map(uuid → id), cierres: [] }
// Cada función recibe la operación, el contexto, la hora y la lista de avisos de esa operación, y
// devuelve los ids que les tocaron a los UUID que creó ({ uuid: id }).
// ---------------------------------------------------------------------------------------------

// La orden como está ahora (la fila ya está bloqueada): un servicio pudo cambiar su total
async function ordenAbierta(ctx) {
    if (ctx.borrada) throw new Conflicto('ORDEN_BORRADA', 'La orden se liberó antes (LIBERAR_MESA).');
    ctx.orden = await Orden.findByPk(ctx.orden.id, { transaction: ctx.t });
    if (ctx.orden.finalizado) {
        throw new Conflicto('ORDEN_COBRADA', 'La orden ya estaba cobrada en el servidor: no se puede modificar.');
    }
    return ctx.orden;
}

// Si la clave del objeto que se crea ya la usó otra cosa (otra orden, otro lote mal armado)
function claveUsada(existe, que) {
    if (existe) throw new Conflicto('CLAVE_USADA', `El UUID ${que} ya se usó para otra cosa en el servidor.`);
}

async function lineaDeLaOrden(ref, ctx, { incluirBorradas = false, incluirZona = false } = {}) {
    const orden_id = ctx.orden.id;
    const t = ctx.t;
    if (ref.tipo === 'entrada') {
        return ContenedorJuego.findOne({ where: { orden_id, tipo: 'ENTRADA' }, transaction: t });
    }
    const Modelo = ref.tipo === 'producto' ? ContenedorProducto : ContenedorJuego;
    const opciones = { transaction: t, paranoid: !incluirBorradas };
    if (ref.tipo === 'producto' && incluirZona)
        opciones.include = [{ model: Producto, attributes: ['zona'], paranoid: false }];
    if (ref.id !== undefined) return Modelo.findOne({ where: { id: ref.id, orden_id }, ...opciones });
    if (ref.tipo === 'juego') return ContenedorJuego.findOne({ where: { clave: ref.uuid, orden_id }, transaction: t });
    // Una línea de producto pedida sin internet: su id quedó en el resultado del PEDIR (de este grupo o de
    // un lote anterior)
    let lineaId = ctx.ids.get(ref.uuid);
    if (lineaId === undefined) {
        const [fila] = await sequelize.query(
            `SELECT (resultado->'ids'->>:uuid)::int AS id FROM operacion_sin_conexion
             WHERE orden_id = :orden_id AND tipo = 'PEDIR' AND estado = 'APLICADA'
               AND resultado->'ids'->>:uuid IS NOT NULL`,
            { replacements: { uuid: ref.uuid, orden_id }, type: QueryTypes.SELECT, transaction: t }
        );
        lineaId = fila?.id;
    }
    return lineaId ? ContenedorProducto.findOne({ where: { id: lineaId, orden_id }, ...opciones }) : null;
}

function avisoDePrecio(avisos, datos, enCatalogo) {
    if (enCatalogo === null || aCentavos(enCatalogo) === datos.foto) return;
    avisos.push({ codigo: 'PRECIO_DISTINTO', ...datos, foto: aBs(datos.foto), catalogo: Number(enCatalogo) });
}

// La entrada de la caja en otra orden (#302). `personas` es el TOTAL de la orden (RN-24), no "+2": en una
// orden que ya tiene entrada, cargarla cambiaría las personas que ya estaban, y no se sabe si son las mismas.
// ⚠ Pendiente de definir con el dueño (P-53): mientras tanto no se suma ni se reemplaza, queda en conflicto.
// El precio es el que la orden guardó al abrirse: si no es el que la caja le dijo al cliente, tampoco.
async function comprobarEntradaEnOtraOrden(op, ctx) {
    const { t } = ctx;
    const previas = await OperacionSinConexion.findAll({
        where: { orden_ref: op.ordenRef, tipo: ['ABRIR_ORDEN', 'ENTRADA'], estado: 'APLICADA' },
        transaction: t
    });
    const laCargoLaCaja = ctx.entradaCargada || previas.some((p) => p.tipo === 'ENTRADA');
    if (!laCargoLaCaja && (await lineaDeLaOrden({ tipo: 'entrada' }, ctx))) {
        throw new Conflicto(
            'ENTRADA_YA_CARGADA',
            'La orden elegida ya tiene entradas cargadas: no se sabe si son las mismas personas. Aplícalo en una mesa libre.'
        );
    }
    const abrir = ctx.abrir ?? previas.find((p) => p.tipo === 'ABRIR_ORDEN');
    if (abrir && abrir.datos.precio_entrada !== aCentavos(ctx.orden.precio_entrada)) {
        throw new Conflicto(
            'PRECIO_DE_ENTRADA_DISTINTO',
            'La orden elegida cobra la entrada a otro precio que el de la caja. Aplícalo en una mesa libre.'
        );
    }
}

const APLICAR = {
    // La orden se crea sin pedir que la mesa esté libre: la caja la vio libre en ese momento. Si al final
    // del grupo la orden quedó abierta, el orquestador ocupa la mesa o, si otro la ocupó, MESA_OCUPADA.
    // ⚠ Decisión a revisar: sin internet la caja no sabe de reservas, así que no puede preguntar si es ese
    // cliente (#49) ni marcar su llegada; el cajero la marca al volver.
    // La mesa (`ctx.mesa`) es la de la caja o la que eligió el administrador al reintentar (#302). Si
    // eligió otra orden, no se abre ninguna: lo que sigue se aplica en esa, que conserva quién la abrió.
    // ⚠ P-51: queda a nombre de la sesión que estaba en la caja, como sus pedidos, descuentos y cobros (#46).
    async ABRIR_ORDEN(op, ctx, hora, avisos) {
        if (ctx.enOtraOrden) return { [op.orden]: (await ordenAbierta(ctx)).id };
        const { mesa } = ctx;
        if (!mesa || mesa.deletedAt) throw new Conflicto('MESA_NO_EXISTE', 'La mesa ya no existe en el servidor.');
        if (!mesa.activo) avisos.push({ codigo: 'MESA_DESACTIVADA', mesa_id: mesa.id });
        claveUsada(
            await Orden.count({ where: { clave: op.orden }, paranoid: false, transaction: ctx.t }),
            'de la orden'
        );
        ctx.orden = await Orden.create(
            {
                mesa_id: mesa.id,
                abierta_por: ctx.sesion.id,
                total: 0,
                finalizado: false,
                modo_juegos: op.datos.modo_juegos,
                precio_entrada: op.datos.precio_entrada === null ? null : aBs(op.datos.precio_entrada).toFixed(2),
                clave: op.orden,
                // La misma huella que POST /ordenes con clave (#282): un reintento por ahí la reconoce
                huella: huellaDe({ mesa: mesa.id }),
                createdAt: hora
            },
            { transaction: ctx.t }
        );
        ctx.creadaEnGrupo = true;
        ctx.ocupaMesa = false;
        return { [op.orden]: ctx.orden.id };
    },

    // Como el pedido por lote de la PWA (ADR-012): un pedido con sus líneas, cada una nueva. Diferencias:
    // el precio es el de la foto, entra entregado y se acepta aunque el producto se haya agotado o
    // desactivado durante el corte (se pidió y se sirvió: queda un aviso).
    async PEDIR(op, ctx, hora, avisos) {
        const orden = await ordenAbierta(ctx);
        const { t } = ctx;
        claveUsada(await Pedido.count({ where: { clave: op.datos.pedido }, transaction: t }), 'del pedido');
        const ids = [...new Set(op.datos.lineas.map((l) => l.producto_id))];
        const productos = new Map(
            (
                await Producto.findAll({
                    where: { id: { [Op.in]: ids } },
                    order: [['id', 'ASC']],
                    paranoid: false,
                    transaction: t
                })
            ).map((p) => [p.id, p])
        );
        for (const linea of op.datos.lineas) {
            const producto = productos.get(linea.producto_id);
            if (!producto) {
                throw new Conflicto('PRODUCTO_NO_EXISTE', `El producto ${linea.producto_id} no existe en el servidor.`);
            }
            if (producto.deletedAt || !producto.activado || producto.estado === false) {
                avisos.push({ codigo: 'PRODUCTO_NO_DISPONIBLE', producto_id: producto.id });
            }
            avisoDePrecio(avisos, { producto_id: producto.id, foto: linea.precio }, producto.precio);
        }
        const pedido = await Pedido.create(
            {
                orden_id: orden.id,
                empleado_id: ctx.sesion.id,
                clave: op.datos.pedido,
                huella: op.huella,
                createdAt: hora
            },
            { transaction: t }
        );
        const creadas = await ContenedorProducto.bulkCreate(
            op.datos.lineas.map((l) => ({
                orden_id: orden.id,
                producto_id: l.producto_id,
                pedido_id: pedido.id,
                precio_unitario: aBs(l.precio).toFixed(2),
                cantidad: l.cantidad,
                comentario: l.comentario,
                // Entregado (decisión 10): si entrara pendiente, cocina vería platos que ya se hicieron
                cantidad_recibido: 0,
                cantidad_preparando: 0,
                cantidad_terminado: 0,
                cantidad_enviado: l.cantidad,
                createdAt: hora
            })),
            { transaction: t, returning: true }
        );
        await actualizarTotalOrden(orden.id, t);
        const resultado = {};
        op.datos.lineas.forEach((l, i) => {
            resultado[l.uuid] = creadas[i].id;
            ctx.ids.set(l.uuid, creadas[i].id);
        });
        return resultado;
    },

    async PRESTAR_JUEGO(op, ctx, hora, avisos) {
        const orden = await ordenAbierta(ctx);
        const { t } = ctx;
        if (orden.modo_juegos === entradaService.MODOS.ENTRADA) {
            throw new Conflicto(
                'ORDEN_EN_MODO_ENTRADA',
                'La orden cobra la entrada por persona: los juegos no se prestan sueltos.'
            );
        }
        claveUsada(
            await ContenedorJuego.count({ where: { clave: op.datos.linea }, paranoid: false, transaction: t }),
            'del préstamo'
        );
        const juego = await Juego.findByPk(op.datos.juego_id, {
            include: [{ association: 'tamano', attributes: ['precio'] }],
            paranoid: false,
            transaction: t
        });
        if (!juego) throw new Conflicto('JUEGO_NO_EXISTE', `El juego ${op.datos.juego_id} no existe en el servidor.`);
        if (juego.deletedAt || juego.activado === false)
            avisos.push({ codigo: 'JUEGO_NO_DISPONIBLE', juego_id: juego.id });
        avisoDePrecio(avisos, { juego_id: juego.id, foto: op.datos.precio }, juego.tamano?.precio ?? null);
        const { juego_id, cantidad, comentario: texto } = op.datos;
        const linea = await ContenedorJuego.create(
            {
                orden_id: orden.id,
                tipo: entradaService.TIPOS_DE_LINEA.PRESTAMO,
                juego_id,
                precio_unitario: aBs(op.datos.precio).toFixed(2),
                cantidad,
                comentario: texto,
                hora_inicio: horaLocalDe(hora),
                clave: op.datos.linea,
                // La misma huella que POST /ordenes-juegos con clave (#282)
                huella: huellaDe({ orden: orden.id, juego: juego_id, cantidad, comentario: texto }),
                createdAt: hora
            },
            { transaction: t }
        );
        await actualizarTotalOrden(orden.id, t);
        return { [op.datos.linea]: linea.id };
    },

    async ENTRADA(op, ctx, hora) {
        const orden = await ordenAbierta(ctx);
        if (ctx.enOtraOrden && orden.modo_juegos === entradaService.MODOS.ENTRADA) {
            await comprobarEntradaEnOtraOrden(op, ctx);
        }
        await entradaService.cargarPersonasEnOrden(orden, op.datos.personas, ctx.t, { hora });
        ctx.entradaCargada = true;
        return {};
    },

    // Quita `cantidad` unidades de una línea (todas = quitar la línea), con las reglas de siempre: nada
    // pagado por ítems (#36), no por debajo de su descuento propio (#248) y no dejar la orden solo con
    // descuentos (#44). Lo que cocina empezó no se quita (#43, RF-76), salvo en una línea pedida sin
    // internet (ver comprobarQueSePuedeQuitar).
    async QUITAR(op, ctx) {
        const orden = await ordenAbierta(ctx);
        const { t } = ctx;
        const ref = op.datos.linea;
        const linea = await lineaDeLaOrden(ref, ctx, { incluirZona: true });
        if (!linea) throw new Conflicto('ITEM_NO_EXISTE', 'La línea no está en la orden o ya se quitó.');
        if (op.datos.cantidad > linea.cantidad) {
            throw new Conflicto(
                'CANTIDAD_MAYOR',
                `Se quieren quitar ${op.datos.cantidad} unidad(es) y la línea tiene ${linea.cantidad}.`,
                { cantidad: linea.cantidad }
            );
        }
        const delModo = ref.uuid !== undefined;
        const nueva = linea.cantidad - op.datos.cantidad;
        if (nueva === 0) {
            await comprobarQueSePuedeQuitar(linea, t, { ignorarEmpezadas: delModo });
            await linea.destroy({ transaction: t });
        } else {
            await comprobarUnidadesPagadas(linea, nueva, t);
            await comprobarDescuentosDeLinea(linea, nueva, t);
            const cambios = { cantidad: nueva };
            if (ref.tipo === 'producto' && delModo) {
                // Entró entregada: las unidades quitadas salen de las entregadas
                const deEntregadas = Math.min(op.datos.cantidad, linea.cantidad_enviado);
                cambios.cantidad_enviado = linea.cantidad_enviado - deEntregadas;
                cambios.cantidad_recibido = Math.max(0, linea.cantidad_recibido - (op.datos.cantidad - deEntregadas));
            } else if (ref.tipo === 'producto') {
                const empezadas = unidadesEmpezadas(linea);
                if (nueva < empezadas) {
                    throw new Conflicto(
                        'ITEM_EN_PREPARACION',
                        `${nombreArea(linea.Producto.zona)} ya empezó ${empezadas}: no se pueden quitar.`,
                        { empezadas }
                    );
                }
                cambios.cantidad_recibido = nueva - empezadas;
            }
            await linea.update(cambios, { transaction: t });
        }
        await actualizarTotalOrden(orden.id, t);
        return {};
    },

    // El papel ya salió, incluso si después se quitó la línea o se cobró la orden.
    async IMPRIMIR(op, ctx, hora, avisos) {
        if (ctx.borrada) throw new Conflicto('ORDEN_BORRADA', 'La orden se liberó antes (LIBERAR_MESA).');
        const zona = normalizarZona(op.datos.zona);
        if (!ZONAS_PRODUCTO.includes(zona)) {
            avisos.push({ codigo: 'IMPRESION_ZONA_INVALIDA', zona });
            return {};
        }

        const cantidades = new Map();
        for (const { linea: ref, cantidad } of op.datos.lineas) {
            if (ref.tipo === 'juego') {
                avisos.push({ codigo: 'IMPRESION_JUEGO' });
                continue;
            }
            const linea = await lineaDeLaOrden(ref, ctx, { incluirBorradas: true });
            if (!linea) {
                avisos.push({ codigo: 'IMPRESION_LINEA_NO_EXISTE', linea: ref });
                continue;
            }
            cantidades.set(linea.id, (cantidades.get(linea.id) ?? 0) + cantidad);
        }
        if (!cantidades.size) return {};

        const { orden, t } = ctx;
        const tipo = impresionService.TIPOS.IMPRESION;
        const clave = op.clave;
        const previa = await Impresion.findOne({ where: { clave }, include: ['lineas'], transaction: t });
        if (previa) {
            // La caja pudo perder la respuesta en línea. Comparamos el papel, sin exigir la misma sesión.
            const misma =
                previa.orden_id === orden.id &&
                previa.tipo === tipo &&
                previa.zona === zona &&
                previa.lineas.length === cantidades.size &&
                previa.lineas.every((l) => cantidades.get(l.contenedor_producto_id) === l.cantidad);
            if (!misma) avisos.push({ codigo: 'IMPRESION_CLAVE_USADA' });
            return {};
        }

        const lineas = Array.from(cantidades, ([linea, cantidad]) => ({ linea, cantidad }));
        lineas.sort((a, b) => a.linea - b.linea);
        const resultado = await impresionService.registrarEnOrden(
            orden,
            { tipo, clave, zona, lineas },
            { empleadoId: ctx.sesion.id, comoHecho: true, hora },
            t
        );
        avisos.push(...resultado.avisos);
        return {};
    },

    // Las reglas de POST /ordenes/:id/descuento (RN-06, #248), con "aplicar igual" ya confirmado: la caja
    // ya lo confirmó y se lo dijo al cliente. Si el descuento dejaría lo pagado por encima del total,
    // conflicto PAGADO_SUPERA_TOTAL, como en línea.
    async DESCONTAR(op, ctx, hora) {
        const orden = await ordenAbierta(ctx);
        const { t } = ctx;
        const { descuento: clave, motivo, porcentaje, monto } = op.datos;
        // En otra orden (#302), un porcentaje de toda la cuenta descontaría también lo que esa orden ya tenía:
        // más de lo que se le dijo al cliente. Un monto o el descuento de un ítem valen lo mismo en las dos.
        if (ctx.enOtraOrden && !op.datos.item && porcentaje > 0) {
            throw new Conflicto(
                'DESCUENTO_EN_OTRA_ORDEN',
                `El descuento de ${porcentaje} % es de toda la cuenta de la caja: en otra orden descontaría también ` +
                    'lo que esa orden ya tenía. Aplícalo en una mesa libre.'
            );
        }
        claveUsada(await Descuento.count({ where: { clave }, paranoid: false, transaction: t }), 'del descuento');
        let item = null;
        if (op.datos.item) {
            const linea = await lineaDeLaOrden(op.datos.item, ctx);
            if (!linea) throw new Conflicto('ITEM_NO_EXISTE', 'El producto o juego del descuento no está en la orden.');
            item = { tipo: linea instanceof ContenedorProducto ? 'producto' : 'juego', id: linea.id };
        }
        const valor = { monto, porcentaje };
        const { descuento } = await ordenService.crearDescuento(
            orden.id,
            {
                motivo,
                valor,
                item,
                empleadoId: ctx.sesion.id,
                confirmar: true,
                clave,
                huella: ordenService.huellaDeDescuento({ orden: String(orden.id), motivo, ...valor, item }),
                fecha: hora
            },
            t
        );
        return { [clave]: descuento.id };
    },

    // Un canje de Dragomonedas no se quita sin internet (las monedas viven en el servidor, decisión 12)
    async QUITAR_DESCUENTO(op, ctx) {
        const orden = await ordenAbierta(ctx);
        const { t } = ctx;
        const ref = op.datos.descuento;
        const descuento =
            typeof ref === 'number'
                ? await Descuento.findByPk(ref, { transaction: t })
                : await Descuento.findOne({ where: { clave: ref }, transaction: t });
        const enLaOrden =
            descuento &&
            (await OrdenDescuento.count({ where: { orden_id: orden.id, descuento_id: descuento.id }, transaction: t }));
        if (!enLaOrden) throw new Conflicto('DESCUENTO_NO_EXISTE', 'El descuento no está en la orden o ya se quitó.');
        if ((await puntosService.descuentosConCanje([descuento.id], t)).length > 0) {
            throw new Conflicto(
                'DESCUENTO_CON_CANJE',
                'El descuento es un canje de Dragomonedas: se quita en la caja con internet.'
            );
        }
        await ordenService.quitarDescuentoDeOrden(orden, descuento.id, { id: ctx.sesion.id, rol: ctx.sesion.rol }, t);
        return {};
    },

    // POST /ordenes/:id/cobros por monto (la cuenta por ítems sin internet queda para después). Si la caja
    // cerró la orden con este cobro (`cierra`) y en el servidor quedó saldo, el orquestador deja el aviso
    // QUEDO_SALDO.
    async COBRAR(op, ctx, hora) {
        const orden = await ordenAbierta(ctx);
        const { t } = ctx;
        const { cobro: clave, pagos } = op.datos;
        claveUsada(await Cobro.count({ where: { clave }, paranoid: false, transaction: t }), 'del cobro');
        const sel = { productos: new Map(), juegos: new Map() };
        const { cobro } = await cuentaService.cobrarOrdenBloqueada(
            orden,
            {
                pagos,
                empleadoId: ctx.sesion.id,
                clave,
                // La misma huella que POST /ordenes/:id/cobros con clave (#282)
                huella: huellaDe(cuentaService.contenidoDelCobro(orden.id, pagos, sel)),
                fecha: hora,
                liberarMesa: ctx.ocupaMesa
            },
            t
        );
        if (op.datos.cierra) ctx.cierres.push(op);
        return { [clave]: cobro.id };
    },

    // Si en el servidor falta más de 0.50 (alguien agregó algo durante el corte), no se cierra: la orden
    // sigue abierta con lo que falta y queda el aviso QUEDO_SALDO. No hay dinero que perder.
    async CERRAR_SIN_PAGO(op, ctx, hora, avisos) {
        const orden = await ordenAbierta(ctx);
        try {
            await cuentaService.cobrarOrdenBloqueada(
                orden,
                { pagos: [], empleadoId: ctx.sesion.id, fecha: hora, liberarMesa: ctx.ocupaMesa },
                ctx.t
            );
        } catch (error) {
            if (error.datos?.codigo !== 'FALTA_PAGAR') throw error;
            avisos.push({ codigo: 'QUEDO_SALDO', falta: error.datos.falta });
        }
        return {};
    },

    // Orden vacía (#44): la caja la abrió y la liberó sin pedir nada
    async LIBERAR_MESA(op, ctx) {
        const orden = await ordenAbierta(ctx);
        const { t } = ctx;
        // La caja liberó SU orden, no la que eligió el administrador (#302), que es de otras personas
        if (ctx.enOtraOrden) {
            throw new Conflicto(
                'LIBERAR_OTRA_ORDEN',
                'La caja liberó la mesa de su orden: no se libera otra orden. Reintenta sin elegir otra orden.'
            );
        }
        const lineas =
            (await ContenedorProducto.count({ where: { orden_id: orden.id }, transaction: t })) +
            (await ContenedorJuego.count({ where: { orden_id: orden.id }, transaction: t }));
        if (lineas > 0)
            throw new Conflicto('ORDEN_CON_ITEMS', 'La orden tiene productos o juegos en el servidor: no se libera.');
        if ((await contarCobros(orden.id, t)) > 0) {
            throw new Conflicto('ORDEN_CON_COBROS', 'La orden tiene cobros: no se libera.');
        }
        if (await OrdenDescuento.count({ where: { orden_id: orden.id }, transaction: t })) {
            throw new Conflicto('ORDEN_CON_DESCUENTOS', 'La orden tiene descuentos: no se libera.');
        }
        await orden.destroy({ transaction: t });
        if (ctx.ocupaMesa) await Mesa.update({ estado: 0 }, { where: { id: orden.mesa_id }, transaction: t });
        ctx.borrada = true;
        return {};
    }
};

module.exports = { TIPOS, Conflicto, errorDeLote, leerOperacion, APLICAR, esObjeto };
