'use strict';

// Revisión de lo que la caja subió sin internet (#298, ADR-016 decisiones 11, 15 y 16).
//
// "Hechos, no órdenes": lo que POST /sin-conexion/lotes no pudo aplicar quedó en operacion_sin_conexion
// como CONFLICTO, y lo que se aplicó pero no cuadra, con avisos. Aquí el administrador
// (sin_conexion.resolver) los ve y los resuelve con una nota:
// - un CONFLICTO pasa a DESCARTADA: el sistema no lo aplica. Lo que haga falta (cobrar, quitar,
//   descontar, abrir la orden en otra mesa) se hace en la caja de siempre, y la nota dice qué se hizo;
// - una operación APLICADA con avisos queda APLICADA y se marca como revisada.
// Las dos guardan quién, cuándo y la nota (resuelta_por, resuelta_en, nota_resolucion). Nada se borra.
//
// Volver a aplicar una orden en conflicto (reintentar, #302) está en reintentoSinConexionService.js.
//
// El candado del cierre (decisión 15) está en jornadaService.cerrar, con conflictosDeJornada().

const { Op } = require('sequelize');
const {
    sequelize,
    OperacionSinConexion,
    LoteSinConexion,
    Jornada,
    Empleado,
    Orden,
    Mesa,
    Piso,
    Producto,
    Juego
} = require('../models');
const { etiquetarMesas } = require('./etiquetaMesaService');
const { errorConEstado } = require('../utils/orderUtils');
const reloj = require('../utils/reloj');

// Largo de operacion_sin_conexion.nota_resolucion en la base (varchar(255))
const LARGO_NOTA = 255;
// Límites técnicos, no del negocio: cuántas operaciones se listan y cuántas se resuelven de una vez
const MAX_LISTADAS = 500;
const MAX_POR_RESOLUCION = 200;

const ESTADOS_DE_LISTA = ['pendientes', 'resueltas'];

// Una operación aplicada con al menos un aviso que nadie revisó
const conAvisosSinRevisar = () => ({
    [Op.and]: [
        { estado: 'APLICADA' },
        { resuelta_en: null },
        sequelize.where(sequelize.fn('jsonb_array_length', sequelize.col('OperacionSinConexion.avisos')), '>', 0)
    ]
});

// Lo ya resuelto: con una nota, o aplicado al reintentar (#302) sin avisos que revisar
const RESUELTAS = () => ({
    [Op.or]: [
        { resuelta_en: { [Op.ne]: null } },
        {
            [Op.and]: [
                { estado: 'APLICADA' },
                { reintentada_en: { [Op.ne]: null } },
                sequelize.where(sequelize.fn('jsonb_array_length', sequelize.col('OperacionSinConexion.avisos')), 0)
            ]
        }
    ]
});

const PENDIENTES = () => ({ [Op.or]: [{ estado: 'CONFLICTO' }, conAvisosSinRevisar()] });

const empleado = (as) => ({ model: Empleado, as, attributes: ['id', 'nombre'], paranoid: false });

const persona = (e) => (e ? { id: e.id, nombre: e.nombre } : null);

// `etiqueta` la pone antes etiquetarMesas (#521)
const mesaComoJSON = (m) => (m ? { id: m.id, nombre: m.nombre, numero: m.numero, etiqueta: m.get('etiqueta') } : null);

// Qué eligió el administrador al reintentar (#302), o null si fue donde decía la caja
function destinoComoJSON({ ordenDestino, mesaDestino }) {
    if (ordenDestino) return { orden_id: ordenDestino.id, mesa: mesaComoJSON(ordenDestino.Mesa) };
    if (mesaDestino) return { orden_id: null, mesa: mesaComoJSON(mesaDestino) };
    return null;
}

// ¿Se puede aplicar lo de la caja en otra orden o mesa (#302)? Solo si la caja abrió la orden y no entró
// porque su mesa estaba ocupada. Si ya se eligió un destino y ahí tampoco entró, el motivo es otro, pero
// se puede elegir de nuevo.
const puedeElegirDestino = (filas) => {
    const enConflicto = filas.filter((f) => f.estado === 'CONFLICTO');
    return (
        enConflicto.some((f) => f.tipo === 'ABRIR_ORDEN') &&
        enConflicto.some((f) => f.motivo === 'MESA_OCUPADA' || f.destino_orden_id || f.destino_mesa_id)
    );
};

function operacionComoJSON(fila, abiertaId) {
    const { lote } = fila;
    return {
        id: fila.id,
        clave: fila.clave,
        tipo: fila.tipo,
        estado: fila.estado,
        motivo: fila.motivo,
        mensaje: fila.mensaje,
        avisos: fila.avisos,
        datos: fila.datos,
        resultado: fila.resultado,
        ocurrio_en: fila.ocurrio_en,
        aplicada_con_hora: fila.aplicada_con_hora,
        // Un conflicto de la jornada abierta no deja cerrar el día (decisión 15)
        bloquea_cierre: fila.estado === 'CONFLICTO' && lote.jornada_id === abiertaId,
        lote: {
            id: lote.id,
            dispositivo: lote.dispositivo,
            subido_en: lote.createdAt,
            jornada: lote.Jornada ? { id: lote.Jornada.id, fecha: lote.Jornada.fecha } : { id: lote.jornada_id },
            sesion: persona(lote.sesion),
            subido_por: persona(lote.subidor)
        },
        resuelta_por: persona(fila.resolvedor),
        resuelta_en: fila.resuelta_en,
        nota_resolucion: fila.nota_resolucion,
        reintentada_por: persona(fila.reintentador),
        reintentada_en: fila.reintentada_en,
        destino: destinoComoJSON(fila)
    };
}

// Mesas de los grupos (la de la orden del servidor o la de ABRIR_ORDEN) y nombres de lo pedido y
// prestado, para que la pantalla diga "2 × Café" y no "producto 14"
async function nombresDe(filas) {
    const ordenIds = new Set();
    const mesaIds = new Set();
    const productoIds = new Set();
    const juegoIds = new Set();
    for (const f of filas) {
        if (f.orden_id) ordenIds.add(f.orden_id);
        if (f.tipo === 'ABRIR_ORDEN') mesaIds.add(f.datos.mesa_id);
        if (f.tipo === 'PEDIR') for (const l of f.datos.lineas ?? []) productoIds.add(l.producto_id);
        if (f.tipo === 'PRESTAR_JUEGO') juegoIds.add(f.datos.juego_id);
    }
    const ordenes = ordenIds.size
        ? await Orden.findAll({ where: { id: [...ordenIds] }, attributes: ['id', 'mesa_id'], paranoid: false })
        : [];
    for (const o of ordenes) mesaIds.add(o.mesa_id);
    const porId = async (Modelo, ids, atributos) =>
        ids.size ? Modelo.findAll({ where: { id: [...ids] }, attributes: atributos, paranoid: false }) : [];
    const [mesas, productos, juegos] = await Promise.all([
        porId(Mesa, mesaIds, ['id', 'nombre', 'numero']),
        porId(Producto, productoIds, ['id', 'nombre']),
        porId(Juego, juegoIds, ['id', 'nombre'])
    ]);
    // También las del destino elegido al reintentar (#302), que vienen con las operaciones
    await etiquetarMesas([...mesas, ...filas.flatMap((f) => [f.mesaDestino, f.ordenDestino?.Mesa])]);
    const mapa = (lista, valor) => Object.fromEntries(lista.map((x) => [x.id, valor(x)]));
    return {
        mesaDeOrden: new Map(ordenes.map((o) => [o.id, o.mesa_id])),
        mesas: mapa(mesas, mesaComoJSON),
        productos: mapa(productos, (p) => p.nombre),
        juegos: mapa(juegos, (j) => j.nombre)
    };
}

// Las operaciones agrupadas por orden (la unidad del lote: todo o nada), en el orden en que llegan
function agrupar(filas, abiertaId, nombres) {
    const grupos = new Map();
    for (const fila of filas) {
        if (!grupos.has(fila.orden_ref)) grupos.set(fila.orden_ref, { orden: fila.orden_ref, filas: [] });
        grupos.get(fila.orden_ref).filas.push(fila);
    }
    return [...grupos.values()].map(({ orden, filas: deLaOrden }) => {
        const ordenId = deLaOrden.find((f) => f.orden_id)?.orden_id ?? null;
        const abrir = deLaOrden.find((f) => f.tipo === 'ABRIR_ORDEN');
        const mesaId = ordenId ? nombres.mesaDeOrden.get(ordenId) : abrir?.datos.mesa_id;
        const operaciones = deLaOrden.map((f) => operacionComoJSON(f, abiertaId));
        return {
            orden,
            orden_id: ordenId,
            mesa: nombres.mesas[mesaId] ?? null,
            conflictos: operaciones.filter((o) => o.estado === 'CONFLICTO').length,
            bloquea_cierre: operaciones.some((o) => o.bloquea_cierre),
            puede_elegir_destino: puedeElegirDestino(deLaOrden),
            operaciones
        };
    });
}

// Dónde se puede aplicar lo de la caja (#302): las órdenes abiertas y las mesas libres de ahora. Solo son
// las opciones de la pantalla: al reintentar se vuelve a comprobar, con bloqueo.
async function destinosPosibles() {
    const [abiertas, mesas] = await Promise.all([
        Orden.findAll({
            where: { finalizado: false },
            attributes: ['id', 'total', 'mesa_id'],
            include: [{ model: Mesa, attributes: ['id', 'nombre', 'numero'], paranoid: false }],
            order: [['id', 'ASC']]
        }),
        Mesa.findAll({
            where: { activo: true, estado: 0 },
            attributes: ['id', 'nombre', 'numero'],
            include: [{ model: Piso, attributes: ['nombre'], where: { activo: true } }],
            order: [
                ['piso_id', 'ASC'],
                ['numero', 'ASC']
            ]
        })
    ]);
    await etiquetarMesas([...abiertas.map((o) => o.Mesa), ...mesas]);
    const ocupadas = new Set(abiertas.map((o) => o.mesa_id));
    return {
        ordenes: abiertas.map((o) => ({ id: o.id, total: Number(o.total), mesa: mesaComoJSON(o.Mesa) })),
        mesas: mesas.filter((m) => !ocupadas.has(m.id)).map((m) => ({ ...mesaComoJSON(m), piso: m.Piso.nombre }))
    };
}

function leerEstadoDeLista(estado) {
    const valor = estado ?? 'pendientes';
    if (!ESTADOS_DE_LISTA.includes(valor)) {
        throw errorConEstado(400, `"estado" tiene que ser ${ESTADOS_DE_LISTA.join(' o ')}.`);
    }
    return valor;
}

/**
 * GET /sin-conexion/revision: lo pendiente de revisar (conflictos y avisos sin revisar) o lo ya resuelto
 * (las últimas MAX_LISTADAS), agrupado por orden.
 */
async function listar({ estado } = {}) {
    const lista = leerEstadoDeLista(estado);
    const resueltas = lista === 'resueltas';
    const where = resueltas ? RESUELTAS() : PENDIENTES();
    const [abierta, filas, conflictos, avisos] = await Promise.all([
        Jornada.findOne({ where: { cerrada_en: null }, attributes: ['id', 'fecha'] }),
        OperacionSinConexion.findAll({
            where,
            include: [
                {
                    model: LoteSinConexion,
                    as: 'lote',
                    include: [{ model: Jornada, attributes: ['id', 'fecha'] }, empleado('sesion'), empleado('subidor')]
                },
                empleado('resolvedor'),
                empleado('reintentador'),
                {
                    model: Orden,
                    as: 'ordenDestino',
                    attributes: ['id'],
                    paranoid: false,
                    include: [{ model: Mesa, attributes: ['id', 'nombre', 'numero'], paranoid: false }]
                },
                { model: Mesa, as: 'mesaDestino', attributes: ['id', 'nombre', 'numero'], paranoid: false }
            ],
            order: resueltas
                ? [
                      [
                          sequelize.fn(
                              'COALESCE',
                              sequelize.col('OperacionSinConexion.resuelta_en'),
                              sequelize.col('OperacionSinConexion.reintentada_en')
                          ),
                          'DESC'
                      ],
                      ['id', 'ASC']
                  ]
                : [
                      ['ocurrio_en', 'ASC'],
                      ['id', 'ASC']
                  ],
            limit: MAX_LISTADAS
        }),
        OperacionSinConexion.count({ where: { estado: 'CONFLICTO' } }),
        OperacionSinConexion.count({ where: conAvisosSinRevisar() })
    ]);
    const nombres = await nombresDe(filas);
    const ordenes = agrupar(filas, abierta?.id ?? null, nombres);
    // Pendientes: primero las órdenes que no dejan cerrar el día, después los demás conflictos y al
    // final las que solo tienen avisos (el sort es estable: dentro de cada grupo, por hora)
    if (!resueltas) {
        const peso = (g) => (g.bloquea_cierre ? 0 : g.conflictos > 0 ? 1 : 2);
        ordenes.sort((a, b) => peso(a) - peso(b));
    }
    return {
        estado: lista,
        jornada_abierta: abierta ? { id: abierta.id, fecha: abierta.fecha } : null,
        pendientes: { conflictos, avisos },
        hay_mas: filas.length === MAX_LISTADAS,
        ordenes,
        // Solo si alguna orden lo necesita: es la mayoría de las veces que no
        destinos: ordenes.some((g) => g.puede_elegir_destino) ? await destinosPosibles() : null,
        nombres: { productos: nombres.productos, juegos: nombres.juegos }
    };
}

function leerResolucion(cuerpo) {
    const { operaciones, nota } = cuerpo ?? {};
    if (
        !Array.isArray(operaciones) ||
        operaciones.length === 0 ||
        operaciones.length > MAX_POR_RESOLUCION ||
        !operaciones.every((id) => Number.isSafeInteger(id) && id > 0)
    ) {
        throw errorConEstado(
            400,
            `"operaciones" tiene que ser una lista de 1 a ${MAX_POR_RESOLUCION} ids de operaciones a resolver.`
        );
    }
    const texto = typeof nota === 'string' ? nota.trim() : '';
    if (!texto) throw errorConEstado(400, 'Para resolver hay que escribir una nota con lo que se hizo.');
    if (texto.length > LARGO_NOTA) {
        throw errorConEstado(400, `La nota no puede tener más de ${LARGO_NOTA} caracteres.`);
    }
    return { ids: [...new Set(operaciones)].sort((a, b) => a - b), nota: texto };
}

/**
 * POST /sin-conexion/revision/resolver: marca como resueltas las operaciones dadas, con una nota.
 * Todo o nada: si una no se puede resolver, no se resuelve ninguna.
 * @param {{ operaciones: number[], nota: string }} cuerpo
 * @param {{ id: number }} quien  el administrador que resuelve
 */
async function resolver(cuerpo, quien) {
    const { ids, nota } = leerResolucion(cuerpo);
    await sequelize.transaction(async (t) => {
        // FOR UPDATE, por id: dos administradores que resuelven lo mismo a la vez se esperan, y el
        // segundo la encuentra resuelta (409) en vez de pisar la nota del primero. Solo se bloquean
        // filas de operacion_sin_conexion, que nadie más bloquea: no se cruza con jornada → orden → mesa.
        const filas = await OperacionSinConexion.findAll({
            where: { id: ids },
            order: [['id', 'ASC']],
            transaction: t,
            lock: t.LOCK.UPDATE
        });
        if (filas.length !== ids.length) {
            const encontradas = new Set(filas.map((f) => f.id));
            const error = errorConEstado(404, 'Alguna de esas operaciones no existe.');
            error.datos = { codigo: 'NO_EXISTE', operaciones: ids.filter((id) => !encontradas.has(id)) };
            throw error;
        }
        const resueltas = filas.filter((f) => f.resuelta_en !== null);
        if (resueltas.length > 0) {
            const error = errorConEstado(
                409,
                'Alguna de esas operaciones ya se resolvió (quizás otro administrador): vuelve a cargar la revisión.'
            );
            error.datos = { codigo: 'YA_RESUELTA', operaciones: resueltas.map((f) => f.id) };
            throw error;
        }
        const sinNada = filas.filter((f) => f.estado !== 'CONFLICTO' && (f.avisos ?? []).length === 0);
        if (sinNada.length > 0) {
            const error = errorConEstado(
                409,
                'Alguna de esas operaciones se aplicó sin avisos: no hay nada que revisar.'
            );
            error.datos = { codigo: 'SIN_NADA_QUE_REVISAR', operaciones: sinNada.map((f) => f.id) };
            throw error;
        }
        const ahora = reloj.ahora();
        for (const fila of filas) {
            await fila.update(
                {
                    // Un conflicto no se aplica: se descarta con la nota. Un aviso ya está aplicado.
                    estado: fila.estado === 'CONFLICTO' ? 'DESCARTADA' : fila.estado,
                    resuelta_por: quien.id,
                    resuelta_en: ahora,
                    nota_resolucion: nota
                },
                { transaction: t }
            );
        }
    });
    return { resueltas: ids.length };
}

/**
 * Conflictos sin resolver de una jornada: los de los lotes que dicen ser de ella (lote.jornada_id).
 * Un DIA_DISTINTO de un lote de otro día es de ese otro día: no bloquea el cierre de este.
 * Se llama desde jornadaService.cerrar, con la jornada ya bloqueada (FOR UPDATE) y su transacción.
 */
async function conflictosDeJornada(jornadaId, transaction) {
    return OperacionSinConexion.findAll({
        where: { estado: 'CONFLICTO' },
        attributes: ['id', 'orden_ref', 'orden_id', 'motivo'],
        include: [{ model: LoteSinConexion, as: 'lote', attributes: [], where: { jornada_id: jornadaId } }],
        order: [['id', 'ASC']],
        transaction
    });
}

module.exports = { listar, resolver, conflictosDeJornada, puedeElegirDestino, LARGO_NOTA, MAX_POR_RESOLUCION };
