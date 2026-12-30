'use strict';

// Los descuentos de asistencia que configura el administrador (#335, RN-01, RF-44): los tramos de atraso, el
// de una falta y el de un permiso. Cada uno es un porcentaje del pago del día o un monto fijo en Bs.
//
// Cambiar un descuento no edita su fila: la borra (lógico) y crea otra. Las asistencias guardan en
// descuento_id la fila con la que se registraron, así que un cambio vale solo para los registros nuevos.
const { DescuentoAtraso, Empleado, sequelize } = require('../models');
const { errorConEstado } = require('../utils/orderUtils');
const { segundosDelDia } = require('../utils/atraso');

const TIPOS = ['PORCENTAJE', 'MONTO'];
const SIN_LLEGADA = ['FALTA', 'PERMISO'];
// Límites técnicos contra errores de tipeo, no reglas del negocio
const MAX_TRAMOS = 20;
const MAX_MINUTOS = 1439;
const MAX_MONTO = 9999.99;

async function vigentes({ transaction } = {}) {
    const filas = await DescuentoAtraso.findAll({ transaction });
    for (const motivo of SIN_LLEGADA) {
        if (!filas.some((f) => f.motivo === motivo)) {
            throw errorConEstado(
                500,
                `Falta el descuento de ${motivo} en la base. Corra las migraciones (npm run db:preparar).`
            );
        }
    }
    return filas;
}

// ---- Entre la fila y lo que ve la pantalla ----

const aValor = (fila) =>
    fila.descuento_monto === null
        ? { tipo: 'PORCENTAJE', valor: fila.descuento_porcentual }
        : { tipo: 'MONTO', valor: Number(fila.descuento_monto) };

// "Desde 10 min" se guarda como 00:10:00 y "más de 25 min", como 00:25:01: el atraso se mide en segundos
// completos y RN-01 usa las dos formas.
const aTramo = (fila) => {
    const segundos = segundosDelDia(fila.cantidad_tiempo);
    return {
        condicion: segundos % 60 === 0 ? 'DESDE' : 'MAS_DE',
        minutos: Math.floor(segundos / 60),
        ...aValor(fila)
    };
};

function aTiempo(minutos, condicion) {
    const partes = [Math.floor(minutos / 60), minutos % 60, condicion === 'MAS_DE' ? 1 : 0];
    return partes.map((n) => String(n).padStart(2, '0')).join(':');
}

// ---- Validación ----

function leerValor(dato, nombre, minimo) {
    const { tipo, valor } = dato ?? {};
    if (!TIPOS.includes(tipo)) throw errorConEstado(400, `${nombre}: el tipo tiene que ser PORCENTAJE o MONTO.`);
    const numero = typeof valor === 'number' ? valor : NaN;
    if (tipo === 'PORCENTAJE') {
        if (!Number.isInteger(numero) || numero < minimo || numero > 100) {
            throw errorConEstado(400, `${nombre}: el porcentaje tiene que ser un entero de ${minimo} a 100.`);
        }
        return { descuento_porcentual: numero, descuento_monto: null };
    }
    // toFixed y no una cuenta: 0.1 + 0.2 no pasa, y no se redondea en silencio
    const minimoBs = minimo && 0.01;
    if (!(numero >= minimoBs && numero <= MAX_MONTO && Number(numero.toFixed(2)) === numero)) {
        throw errorConEstado(
            400,
            `${nombre}: el monto va de Bs ${minimoBs} a Bs ${MAX_MONTO}, con hasta dos decimales.`
        );
    }
    return { descuento_porcentual: null, descuento_monto: numero.toFixed(2) };
}

function leerTramo(tramo, i) {
    const nombre = `Tramo ${i + 1}`;
    const { condicion, minutos } = tramo ?? {};
    if (!['DESDE', 'MAS_DE'].includes(condicion)) {
        throw errorConEstado(400, `${nombre}: la condición tiene que ser DESDE o MAS_DE.`);
    }
    // "Desde 0 min" descontaría también a quien llega a la hora
    const minimo = condicion === 'DESDE' ? 1 : 0;
    if (!Number.isInteger(minutos) || minutos < minimo || minutos > MAX_MINUTOS) {
        throw errorConEstado(400, `${nombre}: los minutos tienen que ser un entero de ${minimo} a ${MAX_MINUTOS}.`);
    }
    return { motivo: 'ATRASO', cantidad_tiempo: aTiempo(minutos, condicion), ...leerValor(tramo, nombre, 1) };
}

function leerPedido({ falta, permiso, atrasos } = {}) {
    if (!Array.isArray(atrasos) || atrasos.length > MAX_TRAMOS) {
        throw errorConEstado(400, `"atrasos" tiene que ser una lista de hasta ${MAX_TRAMOS} tramos.`);
    }
    const tramos = atrasos.map(leerTramo);
    if (new Set(tramos.map((t) => t.cantidad_tiempo)).size !== tramos.length) {
        throw errorConEstado(400, 'Hay dos tramos con los mismos minutos.');
    }
    return [
        ...tramos,
        { motivo: 'FALTA', cantidad_tiempo: null, ...leerValor(falta, 'Falta', 0) },
        { motivo: 'PERMISO', cantidad_tiempo: null, ...leerValor(permiso, 'Permiso', 0) }
    ];
}

// ---- Lectura y escritura ----

// Quién hizo el último cambio y cuándo, o null si siguen los valores que cargó el sistema
async function ultimoCambio(transaction) {
    const filas = await DescuentoAtraso.findAll({ paranoid: false, transaction });
    const cambios = filas.flatMap((f) => [
        { empleadoId: f.creado_por, fecha: f.createdAt },
        { empleadoId: f.quitado_por, fecha: f.deletedAt }
    ]);
    const ultimo = cambios
        .filter((c) => c.empleadoId !== null)
        .reduce((a, b) => (a && a.fecha >= b.fecha ? a : b), null);
    if (!ultimo) return null;
    const empleado = await Empleado.findByPk(ultimo.empleadoId, {
        attributes: ['id', 'nombre'],
        paranoid: false,
        transaction
    });
    return { fecha: ultimo.fecha, empleado };
}

async function obtener({ transaction } = {}) {
    const filas = await vigentes({ transaction });
    const de = (motivo) => aValor(filas.find((f) => f.motivo === motivo));
    return {
        falta: de('FALTA'),
        permiso: de('PERMISO'),
        atrasos: filas
            .filter((f) => f.motivo === 'ATRASO')
            .map(aTramo)
            .sort((a, b) => a.minutos - b.minutos || a.condicion.localeCompare(b.condicion)),
        ultimo_cambio: await ultimoCambio(transaction)
    };
}

const CAMPOS = ['motivo', 'cantidad_tiempo', 'descuento_porcentual', 'descuento_monto'];
const sonIguales = (a, b) => CAMPOS.every((campo) => a[campo] === b[campo]);

/**
 * Reemplaza todos los descuentos por los que llegan. Lo que no cambió conserva su fila.
 *
 * Concurrencia: bloquea la tabla para otras escrituras ANTES de leer. Si dos administradores guardan a la vez,
 * el segundo espera y compara con lo que dejó el primero. Con FOR UPDATE no alcanza, porque no vería las filas
 * que el primero creó. No frena a quien registra una llegada: leer y referenciar una fila se permiten.
 */
async function actualizar(datos, empleadoId) {
    const pedidos = leerPedido(datos ?? {});
    return sequelize.transaction(async (transaction) => {
        await sequelize.query('LOCK TABLE descuento_atraso IN SHARE ROW EXCLUSIVE MODE', { transaction });
        const actuales = await vigentes({ transaction });
        for (const fila of actuales.filter((f) => !pedidos.some((p) => sonIguales(f, p)))) {
            await fila.update({ quitado_por: empleadoId }, { transaction });
            await fila.destroy({ transaction });
        }
        await DescuentoAtraso.bulkCreate(
            pedidos
                .filter((p) => !actuales.some((f) => sonIguales(f, p)))
                .map((p) => ({ ...p, creado_por: empleadoId })),
            { transaction }
        );
        return obtener({ transaction });
    });
}

module.exports = { vigentes, obtener, actualizar };
