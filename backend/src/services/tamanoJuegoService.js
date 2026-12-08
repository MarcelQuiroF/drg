'use strict';

// Tamaños de juego (#37, RF-57, ADR-007). El precio del préstamo sale del tamaño; cada préstamo guarda
// el precio que se cobró en contenedor_juego.precio_unitario (#22). Por eso editar un tamaño no toca
// ninguna orden: no bloquea órdenes ni recalcula totales. Solo cambia lo que se cobra desde ahora.
const { TamanoJuego, Juego, sequelize } = require('../models');

const INDICE_NOMBRE = 'tamano_juego_nombre_unico';

function errorConCodigo(status, mensaje, codigo, datos = {}) {
    const error = new Error(mensaje);
    error.status = status;
    error.datos = { codigo, ...datos };
    return error;
}

// El índice único de la base es la regla ("no hay dos Mediano", sin distinguir mayúsculas). Se
// traduce aquí a un 409 con código, también si dos admins crean el mismo nombre a la vez.
async function conNombreUnico(operacion) {
    try {
        return await operacion();
    } catch (error) {
        if (error.name === 'SequelizeUniqueConstraintError' && error.parent?.constraint === INDICE_NOMBRE) {
            throw errorConCodigo(409, 'Ya existe un tamaño con ese nombre.', 'TAMANO_DUPLICADO');
        }
        throw error;
    }
}

function listarTamanos({ soloActivos = false } = {}) {
    return TamanoJuego.findAll({
        where: soloActivos ? { activo: true } : undefined,
        order: [
            ['precio', 'ASC'],
            ['nombre', 'ASC']
        ]
    });
}

function crearTamano({ nombre, precio, color }) {
    return conNombreUnico(() => TamanoJuego.create({ nombre, precio, color }));
}

// Edita nombre, precio o color, y desactiva o reactiva (`activo`).
// D1 (decisión de Marcelo, 08/12/2026): un tamaño que todavía tiene juegos no se desactiva (409);
// primero se pasan sus juegos a otro tamaño. Así ningún juego apunta a un tamaño inactivo y la
// etiqueta siempre dice el precio que se cobra. Cuenta los juegos no borrados, activos o no.
//
// El tamaño se bloquea (FOR UPDATE) antes de contar sus juegos: crear o editar un juego toma el mismo
// tamaño con FOR SHARE (obtenerTamanoAsignable), así que no se cuela un juego nuevo entre la cuenta y
// la desactivación.
async function actualizarTamano(id, datos) {
    return conNombreUnico(() =>
        sequelize.transaction(async (t) => {
            const tamano = await TamanoJuego.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
            if (!tamano) return null;

            const cambios = {};
            for (const campo of ['nombre', 'precio', 'color', 'activo']) {
                if (datos[campo] !== undefined) cambios[campo] = datos[campo];
            }

            const desactiva = tamano.activo && (cambios.activo === false || cambios.activo === 'false');
            if (desactiva) {
                const juegos = await Juego.count({ where: { tamano_id: tamano.id }, transaction: t });
                if (juegos > 0) {
                    throw errorConCodigo(
                        409,
                        `El tamaño "${tamano.nombre}" tiene ${juegos} juego(s): asígneles otro tamaño antes de desactivarlo.`,
                        'TAMANO_CON_JUEGOS',
                        { juegos }
                    );
                }
            }

            await tamano.update(cambios, { transaction: t });
            return tamano;
        })
    );
}

// El tamaño que se le puede asignar a un juego (al crearlo, editarlo o importarlo): tiene que existir
// (si no, 400) y estar activo (si no, 409). Se toma con FOR SHARE dentro de la transacción del juego:
// si a la vez alguien lo desactiva, una de las dos operaciones espera a la otra (ver actualizarTamano).
async function obtenerTamanoAsignable(tamanoId, transaction) {
    const id = Number(tamanoId);
    const tamano =
        Number.isInteger(id) && id > 0
            ? await TamanoJuego.findByPk(id, { transaction, lock: transaction.LOCK.SHARE })
            : null;
    if (!tamano) throw errorConCodigo(400, 'El tamaño elegido no existe.', 'TAMANO_NO_EXISTE');
    if (!tamano.activo) {
        throw errorConCodigo(409, `El tamaño "${tamano.nombre}" está desactivado: elija otro.`, 'TAMANO_INACTIVO');
    }
    return tamano;
}

// Para la importación por Excel (D2): el tamaño se escribe por su nombre, sin distinguir mayúsculas
// ni espacios sobrantes, igual que el índice único. Devuelve null si no existe.
function buscarPorNombre(nombre, transaction) {
    return TamanoJuego.findOne({
        where: sequelize.where(sequelize.fn('lower', sequelize.col('nombre')), String(nombre).trim().toLowerCase()),
        transaction,
        lock: transaction ? transaction.LOCK.SHARE : undefined
    });
}

module.exports = { listarTamanos, crearTamano, actualizarTamano, obtenerTamanoAsignable, buscarPorNombre };
