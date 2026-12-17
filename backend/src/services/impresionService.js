'use strict';

// Historial de impresiones de la comanda (#293, RF-15, ADR-016 decisión 6).
//
// El personal imprime la comanda de una orden por zona (COCINA o CAFETERIA), eligiendo qué líneas y
// cuántas unidades. El servidor guarda cada impresión para que lo impreso no se vuelva a imprimir, y
// "desmarcar" deja unidades otra vez pendientes para reimprimirlas. Es un historial: desmarcar agrega
// un registro DESMARCADO, no borra la impresión.
//
// - Lo impreso de una línea = Σ IMPRESION − Σ DESMARCADO (impresasPorLinea). Lo pendiente =
//   cantidad − impreso (nunca menos de 0: si bajaron la cantidad después de imprimir, no queda nada).
// - En línea: imprimir más de lo pendiente → 409 SUPERA_PENDIENTE (hay que desmarcar antes);
//   desmarcar más de lo impreso → 409 SUPERA_IMPRESO; una línea de otra zona → 400 LINEA_DE_OTRA_ZONA.
// - Clave obligatoria (ADR-016, decisión 6): cada impresión tiene la suya, para que el modo sin internet
//   la suba sin duplicar. Reintento con lo mismo = 200 `repetido`; la misma clave con otra cosa =
//   409 CLAVE_USADA (utils/idempotencia.js, como #282).
// - Se puede imprimir aunque la orden ya esté cobrada: la cocina sigue preparando y el mesero
//   entregando las comandas de una orden cobrada (#204), e imprimir no cambia dinero.
//
// Bloqueo: la fila de la orden (FOR UPDATE), igual que toda operación que cambia sus líneas (#124). Así
// dos impresiones a la vez de la misma orden se atienden en fila y la segunda ve lo que imprimió la
// primera, y nadie baja la cantidad de una línea entre que se lee lo pendiente y se guarda. No toma la
// jornada: imprimir no depende del día, y tomar un solo bloqueo no puede cruzarse con otro orden.

const { Op, QueryTypes } = require('sequelize');
const { sequelize, Orden, Impresion, ImpresionLinea, ContenedorProducto } = require('../models');
const { bloquearOrden, errorConEstado } = require('../utils/orderUtils');
const { leerClave, huellaDe, errorClaveUsada, conIdempotencia } = require('../utils/idempotencia');
const { ZONAS_PRODUCTO, normalizarZona } = require('../config/zonasProducto');

const TIPOS = Object.freeze({ IMPRESION: 'IMPRESION', DESMARCADO: 'DESMARCADO' });
const RESTRICCION_CLAVE = 'impresion_clave_unica';

// Límites técnicos, no del negocio: cuidan que un error no mande una lista enorme
const MAX_LINEAS = 100;
const MAX_CANTIDAD = 2_147_483_647; // INTEGER de PostgreSQL

function errorConCodigo(status, mensaje, codigo, datos = {}) {
    const error = errorConEstado(status, mensaje);
    error.datos = { codigo, ...datos };
    return error;
}

// ---------------------------------------------------------------------------------------------
// Validación de lo que llega
// ---------------------------------------------------------------------------------------------

function leerOrdenId(valor) {
    const id = Number(valor);
    if (!Number.isSafeInteger(id) || id <= 0) throw errorConEstado(400, 'El id de la orden no es válido.');
    return id;
}

/**
 * Valida el cuerpo de POST /ordenes/:id/impresiones y /desmarcar.
 * @returns {{ clave: string, zona: string, lineas: Array<{ linea: number, cantidad: number }> }}
 *          con las líneas ordenadas por id: dos reintentos con lo mismo en otro orden son lo mismo.
 */
function leerPedido(datos) {
    const invalido = (mensaje) => errorConCodigo(400, mensaje, 'IMPRESION_INVALIDA');
    if (datos === null || typeof datos !== 'object') throw invalido('Falta el cuerpo del pedido.');

    const clave = leerClave(datos.clave, 'de la impresión');
    if (!clave) {
        throw invalido('Falta la clave de la impresión (un UUID que genera la caja y reusa al reintentar).');
    }

    const zona = typeof datos.zona === 'string' ? normalizarZona(datos.zona) : null;
    if (!ZONAS_PRODUCTO.includes(zona)) throw invalido(`La zona tiene que ser ${ZONAS_PRODUCTO.join(' o ')}.`);

    // RF-15: no se puede imprimir sin seleccionar nada
    const { lineas } = datos;
    if (!Array.isArray(lineas) || lineas.length === 0) throw invalido('Elija al menos una línea.');
    if (lineas.length > MAX_LINEAS) throw invalido(`Como máximo ${MAX_LINEAS} líneas por impresión.`);

    const vistas = new Set();
    const leidas = lineas.map((l, i) => {
        const prefijo = `Línea ${i + 1}: `;
        if (l === null || typeof l !== 'object')
            throw invalido(`${prefijo}tiene que ser un objeto con linea y cantidad.`);
        if (!Number.isSafeInteger(l.linea) || l.linea <= 0) throw invalido(`${prefijo}"linea" no es válida.`);
        if (!Number.isInteger(l.cantidad) || l.cantidad < 1 || l.cantidad > MAX_CANTIDAD) {
            throw invalido(`${prefijo}la cantidad tiene que ser un número entero mayor que 0.`);
        }
        if (vistas.has(l.linea)) throw invalido(`${prefijo}la línea ${l.linea} está repetida.`);
        vistas.add(l.linea);
        return { linea: l.linea, cantidad: l.cantidad };
    });
    leidas.sort((a, b) => a.linea - b.linea);
    return { clave, zona, lineas: leidas };
}

// SHA-256 de lo que se pidió. Cuenta también quién imprime, como el cobro (#282).
const huellaDeImpresion = (ordenId, { tipo, zona, lineas }, empleadoId) =>
    huellaDe({ orden_id: ordenId, tipo, zona, lineas, empleado_id: empleadoId });

// ---------------------------------------------------------------------------------------------
// Lectura
// ---------------------------------------------------------------------------------------------

/**
 * Unidades impresas de cada línea (Σ IMPRESION − Σ DESMARCADO). Las líneas sin historial no aparecen.
 * La usan también la foto del modo sin internet (`cantidad_impresa`) y la subida de lotes.
 * @returns {Promise<Map<number, number>>}
 */
async function impresasPorLinea(lineaIds, transaction) {
    if (lineaIds.length === 0) return new Map();
    const filas = await sequelize.query(
        `SELECT il.contenedor_producto_id AS id,
                SUM(CASE WHEN i.tipo = 'IMPRESION' THEN il.cantidad ELSE -il.cantidad END)::int AS impresa
           FROM impresion_linea il
           JOIN impresion i ON i.id = il.impresion_id
          WHERE il.contenedor_producto_id IN (:ids)
          GROUP BY il.contenedor_producto_id`,
        { replacements: { ids: lineaIds }, type: QueryTypes.SELECT, transaction }
    );
    return new Map(filas.map((f) => [f.id, f.impresa]));
}

const INCLUIR_HISTORIAL = [
    { association: 'empleado', attributes: ['id', 'nombre'], paranoid: false },
    {
        association: 'lineas',
        include: [
            {
                model: ContenedorProducto,
                attributes: ['id', 'producto_id', 'comentario'],
                paranoid: false,
                include: [{ association: 'Producto', attributes: ['nombre'], paranoid: false }]
            }
        ]
    }
];

function aRespuesta(impresion) {
    return {
        id: impresion.id,
        orden_id: impresion.orden_id,
        tipo: impresion.tipo,
        zona: impresion.zona,
        clave: impresion.clave,
        ocurrio_en: impresion.ocurrio_en,
        empleado: impresion.empleado ? { id: impresion.empleado.id, nombre: impresion.empleado.nombre } : null,
        lineas: [...impresion.lineas]
            .sort((a, b) => a.contenedor_producto_id - b.contenedor_producto_id)
            .map((l) => ({
                linea: l.contenedor_producto_id,
                producto_id: l.ContenedorProducto?.producto_id ?? null,
                nombre: l.ContenedorProducto?.Producto?.nombre ?? null,
                comentario: l.ContenedorProducto?.comentario ?? null,
                cantidad: l.cantidad
            }))
    };
}

const buscarPorClave = (clave, transaction) =>
    Impresion.findOne({ where: { clave }, include: INCLUIR_HISTORIAL, transaction });

/**
 * GET /ordenes/:id/impresiones: las líneas de producto de la orden con lo impreso y lo pendiente, y el
 * historial (lo más nuevo primero).
 */
async function listar(ordenIdCrudo) {
    const ordenId = leerOrdenId(ordenIdCrudo);
    const orden = await Orden.findByPk(ordenId, { attributes: ['id'] });
    if (!orden) throw errorConEstado(404, 'La orden no existe.');

    const lineas = await ContenedorProducto.findAll({
        where: { orden_id: ordenId },
        attributes: ['id', 'producto_id', 'cantidad', 'comentario'],
        include: [{ association: 'Producto', attributes: ['nombre', 'zona'], paranoid: false }],
        order: [['id', 'ASC']]
    });
    const impresas = await impresasPorLinea(lineas.map((l) => l.id));
    const historial = await Impresion.findAll({
        where: { orden_id: ordenId },
        include: INCLUIR_HISTORIAL,
        order: [['id', 'DESC']]
    });

    return {
        orden_id: ordenId,
        lineas: lineas.map((l) => {
            const impresa = impresas.get(l.id) ?? 0;
            return {
                id: l.id,
                producto_id: l.producto_id,
                nombre: l.Producto?.nombre ?? null,
                zona: l.Producto?.zona ?? null,
                comentario: l.comentario,
                cantidad: l.cantidad,
                cantidad_impresa: impresa,
                pendiente: Math.max(0, l.cantidad - impresa)
            };
        }),
        impresiones: historial.map(aRespuesta)
    };
}

// ---------------------------------------------------------------------------------------------
// Escritura
// ---------------------------------------------------------------------------------------------

/**
 * Guarda una impresión o un desmarcado en una orden que quien llama YA BLOQUEÓ (FOR UPDATE), dentro de
 * su transacción `t`. La usan las rutas de esta issue y la usará la subida de lotes sin internet
 * (`IMPRIMIR`, #288), con la orden bloqueada por ella.
 *
 * @param {object} orden     la orden bloqueada
 * @param {{ tipo, clave, zona, lineas }} pedido  ya validado (leerPedido); `lineas` con ids de contenedor_producto
 * @param {object} opciones
 * @param {number} opciones.empleadoId  quién imprimió
 * @param {Date}   [opciones.hora]      cuándo pasó (sin internet: la de la caja, ya acotada al día)
 * @param {boolean} [opciones.comoHecho] sin internet la impresión YA SALIÓ en papel (ADR-016, decisión 11:
 *        hechos, no órdenes). Entonces imprimir de más o una línea de otra zona no se rechaza: se guarda y
 *        vuelve como aviso (`IMPRESO_DE_MAS`, `ZONA_DISTINTA`), y cuenta también una línea que se quitó
 *        durante el corte. Solo para IMPRESION: un desmarcado siempre sigue las reglas.
 * @returns {Promise<{ impresion: object, avisos: Array<object> }>}
 */
async function registrarEnOrden(orden, pedido, { empleadoId, hora = new Date(), comoHecho = false }, t) {
    const { tipo, clave, zona, lineas: pedidas } = pedido;
    const relajado = comoHecho && tipo === TIPOS.IMPRESION;
    const ids = pedidas.map((l) => l.linea);

    const filas = await ContenedorProducto.findAll({
        where: { id: { [Op.in]: ids }, orden_id: orden.id },
        attributes: ['id', 'cantidad', 'deletedAt'],
        include: [{ association: 'Producto', attributes: ['zona'], paranoid: false }],
        // Sin internet la línea pudo quitarse durante el corte, pero el papel ya salió
        paranoid: !relajado,
        transaction: t
    });
    const porId = new Map(filas.map((f) => [f.id, f]));
    const faltan = ids.filter((id) => !porId.has(id));
    if (faltan.length > 0) {
        throw errorConCodigo(400, 'Hay líneas que no son de esta orden.', 'LINEA_DE_OTRA_ORDEN', { lineas: faltan });
    }

    const avisos = [];
    const otraZona = filas.filter((f) => f.Producto?.zona !== zona).map((f) => f.id);
    if (otraZona.length > 0) {
        if (!relajado) {
            throw errorConCodigo(400, `Hay líneas que no son de la zona ${zona}.`, 'LINEA_DE_OTRA_ZONA', {
                lineas: otraZona
            });
        }
        avisos.push({ codigo: 'ZONA_DISTINTA', lineas: otraZona });
    }

    const impresas = await impresasPorLinea(ids, t);
    for (const { linea, cantidad } of pedidas) {
        const impresa = impresas.get(linea) ?? 0;
        if (tipo === TIPOS.DESMARCADO) {
            if (cantidad > impresa) {
                throw errorConCodigo(
                    409,
                    `La línea ${linea} tiene ${impresa} unidad(es) impresa(s): no se pueden desmarcar ${cantidad}.`,
                    'SUPERA_IMPRESO',
                    { linea, impresa }
                );
            }
            continue;
        }
        // Una línea quitada (borrado lógico) ya no tiene nada pendiente
        const fila = porId.get(linea);
        const pendiente = fila.deletedAt ? 0 : Math.max(0, fila.cantidad - impresa);
        if (cantidad > pendiente) {
            if (!relajado) {
                throw errorConCodigo(
                    409,
                    `La línea ${linea} tiene ${pendiente} unidad(es) sin imprimir: para volver a imprimir, desmárquela primero.`,
                    'SUPERA_PENDIENTE',
                    { linea, pendiente }
                );
            }
            avisos.push({ codigo: 'IMPRESO_DE_MAS', linea, pendiente, impresa: cantidad });
        }
    }

    const impresion = await Impresion.create(
        {
            orden_id: orden.id,
            tipo,
            zona,
            clave,
            huella: huellaDeImpresion(orden.id, pedido, empleadoId),
            empleado_id: empleadoId,
            ocurrio_en: hora
        },
        { transaction: t }
    );
    await ImpresionLinea.bulkCreate(
        pedidas.map((l) => ({ impresion_id: impresion.id, contenedor_producto_id: l.linea, cantidad: l.cantidad })),
        { transaction: t }
    );
    const guardada = await buscarPorClave(clave, t);
    return { impresion: aRespuesta(guardada), avisos };
}

// POST /ordenes/:id/impresiones (tipo IMPRESION) y /desmarcar (DESMARCADO)
async function registrar(tipo, ordenIdCrudo, datos, empleadoId) {
    const ordenId = leerOrdenId(ordenIdCrudo);
    const pedido = { tipo, ...leerPedido(datos) };
    const huella = huellaDeImpresion(ordenId, pedido, empleadoId);

    const revisar = async (t) => {
        const previa = await buscarPorClave(pedido.clave, t);
        if (!previa) return null;
        if (previa.huella !== huella) throw errorClaveUsada('La clave ya se usó en otra impresión.');
        return { impresion: aRespuesta(previa), avisos: [], repetido: true };
    };

    return conIdempotencia({
        clave: pedido.clave,
        restriccion: RESTRICCION_CLAVE,
        revisar,
        trabajo: async (t) => {
            const orden = await bloquearOrden(ordenId, t, { abierta: false });
            // El original pudo terminar mientras este esperaba el bloqueo
            const repetida = await revisar(t);
            if (repetida) return repetida;
            const resultado = await registrarEnOrden(orden, pedido, { empleadoId }, t);
            return { ...resultado, repetido: false };
        }
    });
}

const imprimir = (ordenId, datos, empleadoId) => registrar(TIPOS.IMPRESION, ordenId, datos, empleadoId);
const desmarcar = (ordenId, datos, empleadoId) => registrar(TIPOS.DESMARCADO, ordenId, datos, empleadoId);

module.exports = { TIPOS, listar, imprimir, desmarcar, registrarEnOrden, impresasPorLinea, leerPedido };
