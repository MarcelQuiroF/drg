'use strict';

// POST /sin-conexion/lotes (#288, ADR-016 decisiones 7 a 11): la caja sube la cola de lo que hizo sin
// internet. Las operaciones de cada tipo están en operacionesSinConexion.js; aquí, cómo se aplican.
//
// "Hechos, no órdenes": la caja no pide permiso, cuenta lo que ya pasó. El servidor nunca lo descarta ni
// lo cambia en silencio: lo que no puede aplicar queda en operacion_sin_conexion como CONFLICTO, con su
// motivo, para que una persona lo resuelva (revisionSinConexionService.js, #298).
//
// 1. Idempotencia. El lote y cada operación traen su clave (UUID); el servidor calcula su huella
//    (SHA-256). Una operación ya guardada (aplicada o en conflicto) no se vuelve a aplicar; la misma
//    clave con otro contenido es 409 CLAVE_USADA y no se aplica nada. Se puede reintentar la subida
//    cuantas veces haga falta, también partida de otra forma en lotes nuevos.
// 2. Orden por orden, todo o nada. Las operaciones se agrupan por orden; cada grupo se aplica en UNA
//    transacción, en el orden de la cola, con los bloqueos de siempre: jornada (FOR SHARE) → orden
//    (FOR UPDATE), o jornada → mesa si la orden es nueva. Si una operación no se puede aplicar, se
//    deshace todo el grupo y sus operaciones quedan en conflicto; las demás órdenes siguen.
// 3. Dos subidas a la vez del mismo lote esperan en el mismo bloqueo; la segunda ve las operaciones de
//    la primera y responde "repetido". Si aun así chocan en una restricción única (la clave de la
//    operación, de la orden...), el grupo se reintenta y entonces se ve como repetido.
// 4. Un conflicto se guarda con el día bloqueado, como cualquier escritura del día (#298). El cierre no
//    puede pasar entre que el grupo se evalúa y su conflicto se guarda: si pasó, se vuelve a evaluar.
//
// Reintentar una orden en conflicto desde la revisión (reintentoSinConexionService.js, #302) aplica las
// operaciones con las mismas funciones de este archivo: bloquearOrdenYMesa y evaluarOperaciones. Para que
// una subida y un reintento de la misma orden no se crucen, los dos bloquean las operaciones en conflicto
// de esa orden justo después del día: jornada → operaciones en conflicto → orden → mesa.

const crypto = require('crypto');
const { Op, UniqueConstraintError, DatabaseError } = require('sequelize');
const { sequelize, Jornada, Empleado, Mesa, Orden, LoteSinConexion, OperacionSinConexion } = require('../models');
const { firmanteDeSesion } = require('../utils/jwt');
const { tienePermiso } = require('../config/permisos');
const { errorClaveUsada } = require('../utils/idempotencia');
const reloj = require('../utils/reloj');
const { errorConEstado } = require('../utils/orderUtils');
const { Conflicto, errorDeLote, leerOperacion, APLICAR, esObjeto } = require('./operacionesSinConexion');

// Límites técnicos, no del negocio: la caja parte la cola en lotes de este tamaño
const MAX_OPERACIONES = 100;
// Diferencia de reloj que se acepta sin aviso al acotar la hora al día (ADR-016, decisión 4: "unos
// minutos de margen"). Valor técnico: el reloj de la caja ya viene corregido con la hora del servidor.
const MARGEN_HORA_MS = 5 * 60 * 1000;
const INTENTOS_POR_GRUPO = 3;

// Una carrera entre dos subidas: se deshace el grupo y se vuelve a intentar
class Reintentar extends Error {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const huellaDe = (contenido) => crypto.createHash('sha256').update(JSON.stringify(contenido)).digest('hex');

// ---------------------------------------------------------------------------------------------
// Lo que llega
// ---------------------------------------------------------------------------------------------

function leerLote(cuerpo) {
    if (!esObjeto(cuerpo)) throw errorDeLote('El lote tiene que ser un objeto JSON.');
    const { clave, jornada_id, foto_en, dispositivo, operaciones } = cuerpo;
    if (typeof clave !== 'string' || !UUID.test(clave)) {
        throw errorDeLote('"clave" tiene que ser un UUID (lo genera la caja para este lote).');
    }
    if (!Number.isSafeInteger(jornada_id) || jornada_id <= 0) {
        throw errorDeLote('"jornada_id" tiene que ser el id de la jornada de la foto.');
    }
    const foto = typeof foto_en === 'string' ? new Date(foto_en) : null;
    if (!foto || Number.isNaN(foto.getTime())) {
        throw errorDeLote('"foto_en" tiene que ser la hora del servidor de la foto (ISO 8601).');
    }
    if (
        dispositivo !== undefined &&
        dispositivo !== null &&
        (typeof dispositivo !== 'string' || dispositivo.length > 100)
    ) {
        throw errorDeLote('"dispositivo" tiene que ser un texto de hasta 100 caracteres.');
    }
    if (!Array.isArray(operaciones) || operaciones.length === 0 || operaciones.length > MAX_OPERACIONES) {
        throw errorDeLote(`"operaciones" tiene que tener de 1 a ${MAX_OPERACIONES} operaciones.`);
    }
    const ops = operaciones.map((op, i) => leerOperacion(op, i));

    const claves = new Set();
    const abiertas = new Set();
    const vistas = new Set();
    for (const op of ops) {
        if (claves.has(op.clave)) throw errorDeLote('la clave está repetida en el lote.', op.posicion);
        claves.add(op.clave);
        if (op.tipo === 'ABRIR_ORDEN') {
            // Abrir es lo primero que le pasa a una orden, y una sola vez
            if (vistas.has(op.ordenRef) || abiertas.has(op.ordenRef)) {
                throw errorDeLote('ABRIR_ORDEN tiene que ser la primera operación de su orden.', op.posicion);
            }
            abiertas.add(op.ordenRef);
        }
        vistas.add(op.ordenRef);
    }
    return {
        clave: clave.toLowerCase(),
        jornada_id,
        foto_en: foto,
        dispositivo: dispositivo ?? null,
        sesion: cuerpo.sesion,
        operaciones: ops
    };
}

// Quién tenía la sesión en la caja durante el corte: lo hecho queda a su nombre (decisión 9, ⚠ P-51).
// La sesión de la PWA del personal (alcance `pedidos`) no usa el modo.
async function empleadoDeLaSesion(token) {
    const payload = firmanteDeSesion(token);
    const invalida = (mensaje) => {
        const error = errorDeLote(mensaje);
        error.datos = { codigo: 'SESION_INVALIDA' };
        return error;
    };
    if (!payload || !Number.isSafeInteger(payload.id)) {
        throw invalida('"sesion" tiene que ser el token de la sesión que estaba abierta en la caja.');
    }
    if ((payload.alcance ?? null) !== null)
        throw invalida('La sesión de la aplicación del personal no usa el modo sin internet.');
    const empleado = await Empleado.findByPk(payload.id, { attributes: ['id', 'nombre', 'rol'], paranoid: false });
    if (!empleado) throw invalida('El empleado de la sesión no existe.');
    if (!tienePermiso(empleado.rol, 'sin_conexion.usar')) {
        throw invalida('El empleado de la sesión no tiene el permiso del modo sin internet (sin_conexion.usar).');
    }
    return { id: empleado.id, nombre: empleado.nombre, rol: empleado.rol };
}

// ---------------------------------------------------------------------------------------------
// Idempotencia del lote y de las operaciones
// ---------------------------------------------------------------------------------------------

// Operaciones ya guardadas con esas claves. Si alguna llegó con otro contenido, 409 sin aplicar nada.
async function operacionesGuardadas(ops, transaction) {
    const guardadas = await OperacionSinConexion.findAll({
        where: { clave: { [Op.in]: ops.map((o) => o.clave) } },
        transaction
    });
    const porClave = new Map(guardadas.map((g) => [g.clave, g]));
    const distinta = ops.find((o) => porClave.has(o.clave) && porClave.get(o.clave).huella !== o.huella);
    if (distinta) {
        const error = errorClaveUsada(
            `Operación ${distinta.posicion + 1}: esa clave ya se usó para otra operación. No se aplicó nada del lote.`
        );
        error.datos.operacion = distinta.posicion;
        throw error;
    }
    return porClave;
}

// Guarda el lote (o encuentra el mismo lote de una subida anterior). Otra cosa con la misma clave: 409.
async function registrarLote(lote, huella, sesion, subidoPor) {
    const mismo = (guardado) => {
        if (guardado.huella !== huella) {
            throw errorClaveUsada('Esa clave ya se usó para otro lote: no se aplicó nada.');
        }
        return { lote: guardado, repetido: true };
    };
    const existente = await LoteSinConexion.findOne({ where: { clave: lote.clave } });
    if (existente) return mismo(existente);
    try {
        const creado = await LoteSinConexion.create({
            clave: lote.clave,
            huella,
            dispositivo: lote.dispositivo,
            jornada_id: lote.jornada_id,
            foto_en: lote.foto_en,
            sesion_empleado_id: sesion.id,
            subido_por: subidoPor
        });
        return { lote: creado, repetido: false };
    } catch (error) {
        if (error instanceof UniqueConstraintError)
            return mismo(await LoteSinConexion.findOne({ where: { clave: lote.clave } }));
        throw error;
    }
}

// ---------------------------------------------------------------------------------------------
// Un grupo: las operaciones de una orden, en una transacción
// ---------------------------------------------------------------------------------------------

// Un grupo que no se aplica: `op` es la operación que falló (o null si fue todo el grupo)
class ConflictoDeGrupo extends Error {
    constructor(conflicto, op, ordenId) {
        super(conflicto.message);
        this.conflicto = conflicto;
        this.op = op;
        this.ordenId = ordenId;
    }
}

// La hora con que se aplica una operación: la que dice la caja, acotada entre la apertura del día y la
// hora del servidor (decisión 4). Si se corrige más que el margen, aviso HORA_CORREGIDA.
function horaDe(op, jornada, ahora, avisos) {
    const dicha = new Date(op.ocurrio_en);
    const desde = new Date(jornada.abierta_en);
    const hora = new Date(Math.min(Math.max(dicha.getTime(), desde.getTime()), ahora.getTime()));
    if (Math.abs(hora.getTime() - dicha.getTime()) > MARGEN_HORA_MS) {
        avisos.push({ codigo: 'HORA_CORREGIDA', ocurrio_en: op.ocurrio_en, aplicada: hora.toISOString() });
    }
    return hora;
}

// Un error de una regla (4xx de los servicios) es un conflicto. También un dato que la base rechaza
// (SQLSTATE 22xxx y 23xxx: fuera de rango, CHECK, clave foránea): si fuera un 500, el mismo lote fallaría
// en cada reintento y la cola de la caja no avanzaría nunca. Una clave única repetida no: es una carrera
// entre dos subidas y el grupo se reintenta. Cualquier otro error sigue de largo (500).
function comoConflicto(error) {
    if (error instanceof Conflicto) return error;
    const sqlstate = error.parent?.code;
    if (error instanceof DatabaseError && /^2[23]/.test(sqlstate ?? '')) {
        return new Conflicto('DATOS_RECHAZADOS', 'La base rechazó un dato de la operación.', {
            sqlstate,
            restriccion: error.parent?.constraint ?? null
        });
    }
    if (error.status >= 400 && error.status < 500) {
        const codigo = error.datos?.codigo ?? { 404: 'NO_EXISTE', 409: 'CONFLICTO' }[error.status] ?? 'NO_APLICABLE';
        const { codigo: _codigo, ...datos } = error.datos ?? {};
        return new Conflicto(codigo, error.message, datos);
    }
    return null;
}

// ¿Otro dispositivo agregó, quitó, descontó o cobró algo en esta orden después de la foto (o de la última
// aplicación de lo de la caja en esta orden)? Solo es un aviso (decisión 11): "revisar que no se haya pedido dos veces".
// Sumar a una línea que ya estaba no crea una fila: se ve en `cantidad_cambiada_en` (#322). No se usa
// "updatedAt", que también cambia con el avance de cocina. Una operación que entró al reintentar (#302)
// cuenta desde el reintento, no desde la subida: si no, lo que cambió ella misma parecería de otro.
async function cambioDuranteElCorte(orden, fotoEn, t) {
    const [fila] = await sequelize.query(
        `SELECT GREATEST(
             :fotoEn::timestamptz,
             (SELECT MAX(GREATEST("createdAt", reintentada_en)) FROM operacion_sin_conexion
              WHERE orden_id = :ordenId AND estado = 'APLICADA')
         ) AS desde`,
        { replacements: { fotoEn, ordenId: orden.id }, type: sequelize.QueryTypes.SELECT, transaction: t }
    );
    const [{ cambios }] = await sequelize.query(
        `SELECT
             (SELECT COUNT(*) FROM contenedor_producto
              WHERE orden_id = :ordenId
                AND ("createdAt" > :desde OR "deletedAt" > :desde OR cantidad_cambiada_en > :desde))
           + (SELECT COUNT(*) FROM contenedor_juego
              WHERE orden_id = :ordenId
                AND ("createdAt" > :desde OR "deletedAt" > :desde OR cantidad_cambiada_en > :desde))
           + (SELECT COUNT(*) FROM orden_descuento
              WHERE orden_id = :ordenId AND ("createdAt" > :desde OR "deletedAt" > :desde))
           + (SELECT COUNT(*) FROM cobro
              WHERE orden_id = :ordenId AND ("createdAt" > :desde OR "deletedAt" > :desde)) AS cambios`,
        { replacements: { ordenId: orden.id, desde: fila.desde }, type: sequelize.QueryTypes.SELECT, transaction: t }
    );
    return Number(cambios) > 0;
}

// El día abierto (o null), FOR SHARE: lo primero que bloquea toda escritura
const bloquearDia = (t) => Jornada.findOne({ where: { cerrada_en: null }, transaction: t, lock: t.LOCK.SHARE });

// Las operaciones en conflicto de una orden, por id. Con FOR SHARE (la subida) se espera al reintento que
// las está aplicando; con FOR UPDATE (el reintento, #302), a las subidas y a los otros reintentos. Va
// siempre entre el día y la orden: en otro lugar, una subida y un reintento podrían quedar esperándose.
const bloquearConflictos = (ordenRef, t, lock, opciones = {}) =>
    OperacionSinConexion.findAll({
        where: { orden_ref: ordenRef, estado: 'CONFLICTO' },
        order: [['id', 'ASC']],
        transaction: t,
        lock,
        ...opciones
    });

// Si lo de la caja se aplicó en otra orden (#302), su UUID no es la clave de ninguna orden: dice cuál es
// la operación ABRIR_ORDEN. Así, lo que la caja suba después de esa orden va al mismo lugar.
async function ordenDondeSeAplico(ordenRef, t) {
    const abrir = await OperacionSinConexion.findOne({
        where: { orden_ref: ordenRef, tipo: 'ABRIR_ORDEN', estado: 'APLICADA', orden_id: { [Op.ne]: null } },
        attributes: ['orden_id'],
        transaction: t
    });
    if (!abrir) return null;
    return Orden.findByPk(abrir.orden_id, { paranoid: false, transaction: t, lock: t.LOCK.UPDATE });
}

// Bloquea la orden o la mesa que el grupo va a tocar (el día ya está bloqueado):
// - una orden que ya existe (id del servidor, o UUID de una orden subida en un lote anterior): su fila;
// - una orden nueva (ABRIR_ORDEN en este grupo): la mesa, como POST /ordenes.
// `destino` (#302) es lo que eligió el administrador al reintentar: { orden_id } o { mesa_id }.
// `enOtraOrden`: lo de la caja va a una orden que no abrió la caja.
async function bloquearOrdenYMesa(grupo, t, destino = null) {
    if (destino?.orden_id) {
        const elegida = await Orden.findByPk(destino.orden_id, {
            paranoid: false,
            transaction: t,
            lock: t.LOCK.UPDATE
        });
        return { orden: elegida, mesa: null, enOtraOrden: true };
    }
    const ref = grupo[0].orden;
    const porClave = typeof ref === 'string';
    let orden = porClave
        ? await Orden.findOne({ where: { clave: ref }, paranoid: false, transaction: t, lock: t.LOCK.UPDATE })
        : await Orden.findByPk(ref, { transaction: t, lock: t.LOCK.UPDATE });
    let enOtraOrden = false;
    if (!orden && porClave) {
        orden = await ordenDondeSeAplico(grupo[0].ordenRef, t);
        enOtraOrden = orden !== null;
    }
    let mesa = null;
    const abrir = grupo.find((op) => op.tipo === 'ABRIR_ORDEN');
    if (!orden && abrir) {
        mesa = await Mesa.findByPk(destino?.mesa_id ?? abrir.datos.mesa_id, {
            paranoid: false,
            transaction: t,
            lock: t.LOCK.UPDATE
        });
        // Otra subida la creó mientras se esperaba la mesa: se vuelve a empezar para bloquear la orden
        // primero (si no, el orden de los bloqueos sería mesa → orden)
        if (await Orden.count({ where: { clave: ref }, paranoid: false, transaction: t })) throw new Reintentar();
    }
    return { orden, mesa, enOtraOrden };
}

/**
 * Aplica las operaciones de UNA orden, en el orden dado y con los bloqueos ya tomados: todas o ninguna. Si
 * una no se puede aplicar, lanza ConflictoDeGrupo y quien llama deshace la transacción (o el savepoint).
 * No toca operacion_sin_conexion: la subida inserta las filas y el reintento actualiza las que ya están.
 * @param {object[]} ops  cada una con su `lote` (jornada_id, foto_en) y su `sesion` (quién estaba en la caja)
 * @param {{ jornada, orden, mesa, enOtraOrden: boolean, destino: object|null, t }} bloqueado
 * @returns {Map<string, object>} por clave, las columnas del resultado de cada operación
 */
async function evaluarOperaciones(ops, { jornada, orden, mesa, enOtraOrden, destino = null, t }) {
    const ordenId = orden && !orden.deletedAt ? orden.id : null;
    const deGrupo = (codigo, mensaje) => new ConflictoDeGrupo(new Conflicto(codigo, mensaje), null, ordenId);
    if (!jornada) throw deGrupo('DIA_CERRADO', 'El día se cerró en el servidor durante el corte.');
    if (ops.some((op) => op.lote.jornada_id !== jornada.id)) {
        throw deGrupo('DIA_DISTINTO', 'El día de la foto ya no es el día abierto en el servidor.');
    }
    if (orden?.deletedAt) throw deGrupo('ORDEN_BORRADA', 'La orden se borró o se liberó en el servidor.');
    if (!orden && ops[0].tipo !== 'ABRIR_ORDEN') {
        throw deGrupo('ORDEN_NO_EXISTE', 'La orden no existe en el servidor.');
    }

    const ctx = {
        t,
        sesion: null,
        orden,
        mesa,
        ocupaMesa: Boolean(orden && !orden.finalizado),
        creadaEnGrupo: false,
        enOtraOrden,
        abrir: ops.find((op) => op.tipo === 'ABRIR_ORDEN'),
        borrada: false,
        ids: new Map(),
        cierres: []
    };
    const ahora = reloj.ahora();
    const avisosDe = new Map(ops.map((op) => [op.clave, []]));
    const resultados = new Map();
    const horas = new Map();
    // Si el administrador eligió la orden (#302), ya vio que tenía otras cosas: el aviso saldría siempre
    if (orden && !destino?.orden_id && (await cambioDuranteElCorte(orden, ops[0].lote.foto_en, t))) {
        avisosDe.get(ops[0].clave).push({ codigo: 'CAMBIO_DURANTE_EL_CORTE' });
    }

    for (const op of ops) {
        const avisos = avisosDe.get(op.clave);
        const hora = horaDe(op, jornada, ahora, avisos);
        horas.set(op.clave, hora);
        // Al reintentar, las operaciones pueden ser de lotes con sesiones distintas
        ctx.sesion = op.sesion;
        try {
            resultados.set(op.clave, await APLICAR[op.tipo](op, ctx, hora, avisos));
        } catch (error) {
            const conflicto = comoConflicto(error);
            if (!conflicto) throw error;
            throw new ConflictoDeGrupo(conflicto, op, ordenId);
        }
    }

    const final = ctx.borrada ? null : await Orden.findByPk(ctx.orden.id, { transaction: t });
    // Una orden abierta sin internet que quedó abierta ocupa su mesa, si nadie la ocupó durante el corte
    // (decisión 9). Si la mesa está ocupada, MESA_OCUPADA: se resuelve en la revisión.
    if (ctx.creadaEnGrupo && final && !final.finalizado) {
        const otras = await Orden.count({
            where: { mesa_id: final.mesa_id, finalizado: false, id: { [Op.ne]: final.id } },
            transaction: t
        });
        if (otras > 0 || ctx.mesa.estado === 1) {
            throw new ConflictoDeGrupo(
                new Conflicto(
                    'MESA_OCUPADA',
                    destino?.mesa_id
                        ? 'La mesa elegida está ocupada en el servidor.'
                        : 'La mesa se ocupó en el servidor durante el corte.'
                ),
                ops.find((op) => op.tipo === 'ABRIR_ORDEN'),
                null
            );
        }
        await ctx.mesa.update({ estado: 1 }, { transaction: t });
    }
    // La caja la cerró y en el servidor quedó saldo: se aplica igual, con el aviso
    if (final && !final.finalizado) {
        for (const op of ctx.cierres)
            avisosDe.get(op.clave).push({ codigo: 'QUEDO_SALDO', total: Number(final.total) });
    }

    return new Map(
        ops.map((op) => [
            op.clave,
            {
                orden_id: ctx.borrada || !ctx.orden ? (ordenId ?? null) : ctx.orden.id,
                aplicada_con_hora: horas.get(op.clave),
                estado: 'APLICADA',
                avisos: avisosDe.get(op.clave),
                resultado: { ids: resultados.get(op.clave) ?? {} }
            }
        ])
    );
}

// `evaluado.jornadaId`: el día abierto con que se evaluó el grupo (null si no había). Lo usa
// guardarConflictos para saber si el día cambió antes de guardar el conflicto.
async function aplicarGrupoEn(grupo, t, evaluado) {
    const jornada = await bloquearDia(t);
    evaluado.jornadaId = jornada?.id ?? null;
    // Si el administrador está reintentando esta orden, se lo espera: lo que llega se aplica después
    await bloquearConflictos(grupo[0].ordenRef, t, t.LOCK.SHARE, { attributes: ['id'] });
    const { orden, mesa, enOtraOrden } = await bloquearOrdenYMesa(grupo, t);

    // Con los bloqueos tomados: si otra subida ya aplicó estas operaciones, se ven ahora
    const guardadas = await operacionesGuardadas(grupo, t);
    const nuevas = grupo.filter((op) => !guardadas.has(op.clave));
    if (nuevas.length === 0) return;

    const previa = await OperacionSinConexion.findOne({
        where: { orden_ref: grupo[0].ordenRef, estado: 'CONFLICTO' },
        transaction: t
    });
    if (previa) {
        throw new ConflictoDeGrupo(
            new Conflicto(
                'ORDEN_EN_CONFLICTO',
                'Una operación anterior de esta orden está en conflicto: espera la revisión del administrador.'
            ),
            null,
            orden && !orden.deletedAt ? orden.id : null
        );
    }

    const resultados = await evaluarOperaciones(nuevas, { jornada, orden, mesa, enOtraOrden, t });
    await OperacionSinConexion.bulkCreate(
        nuevas.map((op) => ({ ...filaDe(op), ...resultados.get(op.clave) })),
        { transaction: t }
    );
}

const filaDe = (op) => ({
    clave: op.clave,
    huella: op.huella,
    lote_id: op.lote.id,
    posicion: op.posicion,
    tipo: op.tipo,
    orden_ref: op.ordenRef,
    ocurrio_en: op.ocurrio_en,
    datos: op.datos
});

// Cómo queda una operación de un grupo que no se aplicó: la que falló, con su motivo; las otras, con
// ORDEN_EN_CONFLICTO
function conflictoDe(op, { conflicto, op: fallida }) {
    const propia = !fallida || op === fallida;
    return {
        estado: 'CONFLICTO',
        motivo: propia ? conflicto.codigo : 'ORDEN_EN_CONFLICTO',
        mensaje: propia
            ? conflicto.message
            : `No se aplicó: la operación ${fallida.posicion + 1} de esta orden quedó en conflicto (${conflicto.codigo}).`,
        resultado: propia && Object.keys(conflicto.datos).length > 0 ? { datos: conflicto.datos } : null
    };
}

// El grupo no se aplicó: todas sus operaciones nuevas quedan en conflicto (conflictoDe). Si otra subida ya
// las guardó, no se pisan (ON CONFLICT DO NOTHING).
//
// El candado del cierre (#298): el día no se cierra con conflictos sin resolver. El grupo se evaluó con
// el día bloqueado (FOR SHARE), pero esa transacción se deshizo; entre ella y esta, el día se pudo cerrar
// sin ver este conflicto. Por eso se vuelve a bloquear el día abierto (FOR SHARE: el cierre, que lo pide
// FOR UPDATE, espera a que el conflicto quede guardado y entonces lo ve) y, si ya no es el mismo con que
// se evaluó (se cerró, se reabrió o se abrió otro), se reintenta el grupo: con el día cerrado queda como
// DIA_CERRADO, que es lo que pasó para el servidor (llegó después del cierre).
//
// Lo mismo con ORDEN_EN_CONFLICTO: si en el medio el administrador reintentó la orden y se aplicó (#302), ya
// no hay nada que esperar y el grupo se vuelve a evaluar.
async function guardarConflictos(grupo, fallo, evaluado) {
    await sequelize.transaction(async (t) => {
        const abierta = await bloquearDia(t);
        if ((abierta?.id ?? null) !== evaluado.jornadaId) throw new Reintentar();
        const enConflicto = await bloquearConflictos(grupo[0].ordenRef, t, t.LOCK.SHARE, { attributes: ['id'] });
        if (fallo.conflicto.codigo === 'ORDEN_EN_CONFLICTO' && enConflicto.length === 0) throw new Reintentar();
        const guardadas = await operacionesGuardadas(grupo, t);
        const nuevas = grupo.filter((op) => !guardadas.has(op.clave));
        await OperacionSinConexion.bulkCreate(
            nuevas.map((op) => ({ ...filaDe(op), orden_id: fallo.ordenId, ...conflictoDe(op, fallo) })),
            { transaction: t, ignoreDuplicates: true }
        );
    });
}

async function aplicarGrupo(grupo) {
    for (let intento = 1; intento <= INTENTOS_POR_GRUPO; intento++) {
        const evaluado = { jornadaId: null };
        try {
            await sequelize.transaction((t) => aplicarGrupoEn(grupo, t, evaluado));
            return;
        } catch (error) {
            if (error instanceof ConflictoDeGrupo) {
                try {
                    await guardarConflictos(grupo, error, evaluado);
                    return;
                } catch (alGuardar) {
                    // El día cambió entre la evaluación y el guardado: se vuelve a evaluar el grupo
                    if (!(alGuardar instanceof Reintentar)) throw alGuardar;
                }
            } else if (!(error instanceof Reintentar || error instanceof UniqueConstraintError)) {
                throw error;
            }
        }
    }
    throw errorConEstado(500, 'No se pudo aplicar una orden del lote: otra subida la está aplicando. Reintente.');
}

// ---------------------------------------------------------------------------------------------
// La ruta
// ---------------------------------------------------------------------------------------------

function operacionComoJSON(fila, repetida) {
    return {
        clave: fila.clave,
        tipo: fila.tipo,
        orden: fila.orden_ref,
        orden_id: fila.orden_id,
        estado: fila.estado,
        motivo: fila.motivo,
        mensaje: fila.mensaje,
        avisos: fila.avisos,
        ids: fila.resultado?.ids ?? {},
        repetida
    };
}

/**
 * Aplica un lote de la cola del modo sin internet.
 * @param {object} cuerpo  { clave, jornada_id, foto_en, sesion, dispositivo?, operaciones: [...] }
 * @param {{ id: number }} subidoPor  quien sube (la sesión de ahora, con sin_conexion.usar)
 * @returns {{ lote, operaciones, resumen }}
 */
async function subirLote(cuerpo, subidoPor) {
    const lote = leerLote(cuerpo);
    const sesion = await empleadoDeLaSesion(lote.sesion);
    if (!(await Jornada.count({ where: { id: lote.jornada_id } }))) {
        throw errorDeLote('"jornada_id" no es una jornada del servidor.');
    }
    const huella = huellaDe({
        jornada_id: lote.jornada_id,
        foto_en: lote.foto_en.toISOString(),
        dispositivo: lote.dispositivo,
        sesion: sesion.id,
        operaciones: lote.operaciones.map((op) => [op.clave, op.huella])
    });

    // Antes de guardar nada: una clave de operación usada para otra cosa corta el lote entero
    const yaEstaban = await operacionesGuardadas(lote.operaciones);
    const { lote: guardado, repetido } = await registrarLote(lote, huella, sesion, subidoPor.id);

    // Grupos por orden, en el orden de su primera operación en la cola
    const operacionesDelLote = lote.operaciones.map((op) => ({ ...op, lote: guardado, sesion }));
    const grupos = Map.groupBy(operacionesDelLote, (op) => op.ordenRef);
    for (const grupo of grupos.values()) await aplicarGrupo(grupo);

    const filas = new Map(
        (
            await OperacionSinConexion.findAll({
                where: { clave: { [Op.in]: lote.operaciones.map((o) => o.clave) } }
            })
        ).map((f) => [f.clave, f])
    );
    const operaciones = lote.operaciones.map((op) => operacionComoJSON(filas.get(op.clave), yaEstaban.has(op.clave)));
    const contar = (estado) => operaciones.filter((o) => o.estado === estado).length;
    return {
        lote: { id: guardado.id, clave: guardado.clave, repetido },
        operaciones,
        resumen: { aplicadas: contar('APLICADA'), conflictos: contar('CONFLICTO'), descartadas: contar('DESCARTADA') }
    };
}

module.exports = {
    subirLote,
    MAX_OPERACIONES,
    MARGEN_HORA_MS,
    // Para reintentar una orden en conflicto (reintentoSinConexionService.js, #302)
    INTENTOS_POR_GRUPO,
    Reintentar,
    ConflictoDeGrupo,
    bloquearDia,
    bloquearConflictos,
    bloquearOrdenYMesa,
    evaluarOperaciones,
    conflictoDe
};
