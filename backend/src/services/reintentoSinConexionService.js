'use strict';

// POST /sin-conexion/revision/reintentar (#302, ADR-016 decisión 16): el administrador vuelve a aplicar una
// orden que quedó en conflicto, donde decía la caja o, si su mesa estaba ocupada, en otra orden o mesa.
//
// Se aplica como si llegara de nuevo, con las funciones de la subida (loteSinConexionService.js): las
// mismas reglas, la hora y los precios de la caja, a nombre de quien tenía la sesión, y todo o nada.
//
// - Van juntas TODAS las operaciones en conflicto de la orden, también las de otros lotes, en el orden de la
//   cola (lote y posición). Por eso se reintenta una orden y no una operación.
// - Todo pasa en UNA transacción: se bloquean el día y las operaciones en conflicto, y lo demás corre en un
//   savepoint. Si algo no se puede aplicar, se vuelve al savepoint (no queda nada a medias) y se guarda el
//   motivo nuevo sin haber soltado los bloqueos: entre evaluar y guardar no se cuela nadie.
// - Dos reintentos a la vez, aunque elijan destinos distintos, esperan en las mismas operaciones: el
//   segundo ya no las encuentra en conflicto y recibe 409.
// - `datos` no se toca. Quién reintentó, cuándo y qué eligió va en sus propias columnas.

const { UniqueConstraintError } = require('sequelize');
const { sequelize, Orden, Mesa, Piso, Empleado, LoteSinConexion, OperacionSinConexion } = require('../models');
const { errorConEstado } = require('../utils/orderUtils');
const reloj = require('../utils/reloj');
const {
    INTENTOS_POR_GRUPO,
    Reintentar,
    ConflictoDeGrupo,
    bloquearDia,
    bloquearConflictos,
    bloquearOrdenYMesa,
    evaluarOperaciones,
    conflictoDe
} = require('./loteSinConexionService');
const { puedeElegirDestino } = require('./revisionSinConexionService');

// La orden como la nombró la caja (orden_ref): el id del servidor o el UUID de una orden abierta sin internet
const ORDEN_REF = /^(\d{1,10}|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
// Más que esto no cabe en un id (integer de PostgreSQL)
const MAXIMO_ID = 2_147_483_647;

const esId = (valor) => Number.isSafeInteger(valor) && valor > 0 && valor <= MAXIMO_ID;

function errorConCodigo(status, codigo, mensaje) {
    const error = errorConEstado(status, mensaje);
    error.datos = { codigo };
    return error;
}

function leerReintento(cuerpo) {
    const { orden, destino } = cuerpo ?? {};
    if (typeof orden !== 'string' || !ORDEN_REF.test(orden)) {
        throw errorConEstado(400, '"orden" tiene que ser la orden como la muestra la revisión.');
    }
    const ref = orden.toLowerCase();
    if (destino === undefined || destino === null) return { ref, destino: null };
    const { orden_id: ordenId, mesa_id: mesaId } = destino;
    const unaOrden = esId(ordenId) && mesaId === undefined;
    const unaMesa = esId(mesaId) && ordenId === undefined;
    if (!unaOrden && !unaMesa) {
        throw errorConEstado(400, '"destino" tiene que ser { "orden_id": … } o { "mesa_id": … }.');
    }
    return { ref, destino: unaOrden ? { orden_id: ordenId } : { mesa_id: mesaId } };
}

// Las operaciones en conflicto de la orden, bloqueadas y en el orden de la cola. Se leen dos veces: mientras
// se esperaba el bloqueo, una subida pudo guardar otro conflicto de la misma orden, que la primera consulta
// no ve. Con las filas ya bloqueadas, ninguna subida puede agregar otro (bloquearConflictos).
async function operacionesEnConflicto(ref, t) {
    await bloquearConflictos(ref, t, t.LOCK.UPDATE, { attributes: ['id'] });
    const filas = await bloquearConflictos(ref, t, t.LOCK.UPDATE);
    if (filas.length === 0) {
        if (await OperacionSinConexion.count({ where: { orden_ref: ref }, transaction: t })) {
            throw errorConCodigo(
                409,
                'SIN_CONFLICTOS',
                'Esa orden ya no tiene nada en conflicto (quizás otro administrador): vuelva a cargar la revisión.'
            );
        }
        throw errorConCodigo(404, 'NO_EXISTE', 'La caja no subió nada de esa orden.');
    }
    return filas.sort((a, b) => a.lote_id - b.lote_id || a.posicion - b.posicion);
}

// Lo que el administrador eligió tiene que existir. Si está libre o abierta se mira después, con bloqueo.
async function comprobarDestino(filas, destino, t) {
    if (!destino) return;
    if (!puedeElegirDestino(filas)) {
        throw errorConCodigo(
            409,
            'DESTINO_NO_CORRESPONDE',
            'Solo se elige otra orden o mesa cuando la mesa de la caja estaba ocupada (MESA_OCUPADA).'
        );
    }
    if (destino.orden_id) {
        if (await Orden.count({ where: { id: destino.orden_id }, transaction: t })) return;
        throw errorConCodigo(404, 'NO_EXISTE', 'La orden elegida no existe.');
    }
    const mesa = await Mesa.findByPk(destino.mesa_id, { transaction: t });
    if (!mesa) throw errorConCodigo(404, 'NO_EXISTE', 'La mesa elegida no existe.');
    // Como al abrir una orden: ni una mesa desactivada ni una de un piso desactivado
    const piso = mesa.activo ? await Piso.findByPk(mesa.piso_id, { transaction: t }) : null;
    if (!piso?.activo) throw errorConCodigo(409, 'MESA_DESACTIVADA', 'La mesa elegida está desactivada.');
}

// Las filas guardadas, como las operaciones que recibe la subida: con su lote (día y foto) y la sesión que
// estaba abierta en la caja. `datos` ya está validado y normalizado: no se vuelve a leer.
async function comoOperaciones(filas, t) {
    const lotes = new Map(
        (
            await LoteSinConexion.findAll({
                where: { id: [...new Set(filas.map((f) => f.lote_id))] },
                include: [{ model: Empleado, as: 'sesion', attributes: ['id', 'nombre', 'rol'], paranoid: false }],
                transaction: t
            })
        ).map((lote) => [lote.id, lote])
    );
    return filas.map((fila) => {
        const lote = lotes.get(fila.lote_id);
        const { id, nombre, rol } = lote.sesion;
        return {
            clave: fila.clave,
            huella: fila.huella,
            tipo: fila.tipo,
            orden: /^\d+$/.test(fila.orden_ref) ? Number(fila.orden_ref) : fila.orden_ref,
            ordenRef: fila.orden_ref,
            ocurrio_en: fila.ocurrio_en.toISOString(),
            datos: fila.datos,
            posicion: fila.posicion,
            lote,
            sesion: { id, nombre, rol }
        };
    });
}

async function reintentarEn(ref, destino, quien, t) {
    const jornada = await bloquearDia(t);
    const filas = await operacionesEnConflicto(ref, t);
    await comprobarDestino(filas, destino, t);
    const ops = await comoOperaciones(filas, t);

    let resultados = null;
    let fallo = null;
    try {
        // Una transacción dentro de otra es un SAVEPOINT: si falla, se deshace solo esto
        resultados = await sequelize.transaction({ transaction: t }, async (interna) => {
            const bloqueado = await bloquearOrdenYMesa(ops, interna, destino);
            return evaluarOperaciones(ops, { ...bloqueado, jornada, destino, t: interna });
        });
    } catch (error) {
        if (!(error instanceof ConflictoDeGrupo)) throw error;
        fallo = error;
    }

    const reintento = {
        reintentada_por: quien.id,
        reintentada_en: reloj.ahora(),
        destino_orden_id: destino?.orden_id ?? null,
        destino_mesa_id: destino?.mesa_id ?? null
    };
    for (const [i, fila] of filas.entries()) {
        const op = ops[i];
        // Aplicada, conserva el motivo del conflicto que tenía: dice por qué hubo que reintentarla
        const cambios = fallo ? conflictoDe(op, fallo) : { ...resultados.get(op.clave), mensaje: null };
        await fila.update({ ...cambios, ...reintento }, { transaction: t });
    }
    return {
        orden: ref,
        estado: fallo ? 'CONFLICTO' : 'APLICADA',
        orden_id: filas[0].orden_id,
        motivo: fallo?.conflicto.codigo ?? null,
        mensaje: fallo?.conflicto.message ?? null,
        operaciones: filas.length,
        avisos: fallo ? 0 : filas.filter((f) => f.avisos.length > 0).length
    };
}

/**
 * Reintenta todas las operaciones en conflicto de una orden.
 * @param {{ orden: string, destino?: { orden_id: number } | { mesa_id: number } }} cuerpo
 * @param {{ id: number }} quien  el administrador que reintenta
 * @returns {{ orden, estado: 'APLICADA'|'CONFLICTO', orden_id, motivo, mensaje, operaciones, avisos }}
 */
async function reintentar(cuerpo, quien) {
    const { ref, destino } = leerReintento(cuerpo);
    for (let intento = 1; intento <= INTENTOS_POR_GRUPO; intento++) {
        try {
            return await sequelize.transaction((t) => reintentarEn(ref, destino, quien, t));
        } catch (error) {
            // Una carrera por una clave única: se deshizo todo y se vuelve a intentar, como en la subida
            if (!(error instanceof Reintentar || error instanceof UniqueConstraintError)) throw error;
        }
    }
    throw errorConEstado(409, 'Otra operación está usando esa orden. Vuelva a intentar.');
}

module.exports = { reintentar };
