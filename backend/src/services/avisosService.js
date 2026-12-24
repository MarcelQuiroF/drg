'use strict';

// Aviso de "Listo" al mesero con la app minimizada o el celular bloqueado (#386, RF-65, ADR-019).
const { col, Op } = require('sequelize');
const { Empleado, SuscripcionAviso, sequelize } = require('../models');
const { leerClaves, PERMISOS_PARA_RECIBIR } = require('../config/avisos');
const { empleadoTienePermiso, permiteElAlcance } = require('../config/permisos');
const notificacionPush = require('../utils/notificacionPush');
const { errorConEstado } = require('../utils/orderUtils');
const reloj = require('../utils/reloj');
const logger = require('../config/logger');
const { detalleError } = require('../utils/detalleError');

const ALCANCE = 'pedidos';
// Valores técnicos. Un aviso de hace más de 10 minutos ya no sirve: mejor que no llegue.
const SEGUNDOS_QUE_ESPERA = 10 * 60;
const CELULARES_POR_EMPLEADO = 5;
const MAX_ENDPOINT = 1024;
// Lo que responde el servicio cuando el celular desinstaló la app o quitó el permiso
const YA_NO_EXISTE = [404, 410];

const clavePublica = () => leerClaves()?.publicKey ?? null;

function errorConCodigo(estado, codigo, mensaje) {
    const error = errorConEstado(estado, mensaje);
    error.datos = { codigo };
    return error;
}

const mide = (texto, bytes) =>
    typeof texto === 'string' && /^[\w-]+$/.test(texto) && Buffer.from(texto, 'base64url').length === bytes;

function leerSuscripcion(datos) {
    const { endpoint, keys } = datos ?? {};
    if (
        typeof endpoint !== 'string' ||
        endpoint.length > MAX_ENDPOINT ||
        !notificacionPush.esServicioConocido(endpoint) ||
        !mide(keys?.p256dh, 65) ||
        !mide(keys?.auth, 16)
    ) {
        throw errorConCodigo(400, 'SUSCRIPCION_INVALIDA', 'Este navegador no se puede suscribir a los avisos.');
    }
    return { endpoint, p256dh: keys.p256dh, auth: keys.auth };
}

/**
 * Guarda el celular desde el que se pide, atado a su sesión: cuando esa sesión se cierra o vence, deja de recibir
 * avisos. Repetirlo no crea otra fila (la app lo manda en cada inicio de sesión).
 * @param {{ id: number, alcance: string|null }} empleado
 * @param {{ id: string, venceEn: Date }} sesion
 */
async function suscribir(empleado, sesion, datos) {
    const suscripcion = leerSuscripcion(datos);
    if (empleado.alcance !== ALCANCE) {
        throw errorConCodigo(403, 'SOLO_EN_PEDIDOS', 'Los avisos se activan desde la app de pedidos.');
    }
    if (!leerClaves()) {
        throw errorConCodigo(409, 'AVISOS_APAGADOS', 'Los avisos no están configurados en este servidor.');
    }

    await sequelize.transaction(async (transaction) => {
        await SuscripcionAviso.upsert(
            { ...suscripcion, empleado_id: empleado.id, sesion: sesion.id, vence_en: sesion.venceEn },
            { conflictFields: ['endpoint'], transaction }
        );
        // De paso se borra lo que ya no vale, así la tabla no crece y no hace falta una tarea aparte
        await SuscripcionAviso.destroy({
            where: {
                [Op.or]: [
                    { vence_en: { [Op.lte]: reloj.ahora() } },
                    { empleado_id: empleado.id, sesion: { [Op.ne]: sesion.id } }
                ]
            },
            transaction
        });
        const sobrantes = await SuscripcionAviso.findAll({
            attributes: ['id'],
            where: { empleado_id: empleado.id },
            order: [
                ['updatedAt', 'DESC'],
                ['id', 'DESC']
            ],
            offset: CELULARES_POR_EMPLEADO,
            transaction
        });
        if (sobrantes.length)
            await SuscripcionAviso.destroy({ where: { id: sobrantes.map(({ id }) => id) }, transaction });
    });
}

// Los permisos y la sesión se miran al enviar, no al suscribir: un cambio de rol, una sesión cerrada o un empleado
// desactivado valen desde el aviso siguiente (como en cada petición, #60 y #191).
async function celularesPorAvisar() {
    const suscripciones = await SuscripcionAviso.findAll({
        where: { vence_en: { [Op.gt]: reloj.ahora() }, sesion: { [Op.eq]: col('Empleado.sesion_pedidos') } },
        include: [{ model: Empleado, required: true, where: { activo: true } }]
    });
    return suscripciones.filter(({ Empleado: empleado }) =>
        PERMISOS_PARA_RECIBIR.every(
            (permiso) => empleadoTienePermiso(empleado, permiso) && permiteElAlcance(ALCANCE, permiso)
        )
    );
}

const nombreMesa = (mesa) => mesa?.nombre || (mesa?.numero != null ? `Mesa ${mesa.numero}` : 'Sin mesa');

async function enviarA(suscripcion, contenido, opciones) {
    try {
        await notificacionPush.enviar(suscripcion, contenido, opciones);
    } catch (error) {
        if (YA_NO_EXISTE.includes(error.statusCode)) {
            await SuscripcionAviso.destroy({ where: { id: suscripcion.id } });
            return;
        }
        // Sin la dirección del celular: con ella se le puede escribir
        const servicio = new URL(suscripcion.endpoint).hostname;
        logger.error(`Aviso de "Listo": falló ${servicio} (${error.statusCode ?? error.code ?? error.name}).`);
    }
}

async function enviarListo(comanda) {
    const claves = leerClaves();
    if (!claves) return;
    const celulares = await celularesPorAvisar();
    // Las unidades listas en total, no las que se sumaron: este aviso reemplaza en el celular al anterior de la
    // misma línea (mismo tag), así que tiene que contar también lo que decía aquel.
    const contenido = {
        titulo: `Listo · ${nombreMesa(comanda.mesa)}`,
        texto: `${comanda.listo} × ${comanda.producto.nombre}`,
        tag: `listo-${comanda.id}`
    };
    const opciones = { claves, segundos: SEGUNDOS_QUE_ESPERA, tema: contenido.tag };
    await Promise.all(celulares.map((celular) => enviarA(celular, contenido, opciones)));
}

/**
 * Avisa que hay unidades listas. Se llama DESPUÉS de confirmar la transacción y sin esperarla: el cambio de cocina no
 * tarda más ni falla porque Google o Apple no respondan. Nunca rechaza. La promesa es para las pruebas.
 * @param {object} comanda la que devuelve comandaService (aComanda)
 */
async function avisarListo(comanda) {
    try {
        await enviarListo(comanda);
    } catch (error) {
        logger.error({ error: detalleError(error) }, 'Aviso de "Listo": no se pudo enviar.');
    }
}

module.exports = { clavePublica, suscribir, avisarListo, CELULARES_POR_EMPLEADO };
