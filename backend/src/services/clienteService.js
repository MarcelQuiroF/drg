const { Cliente, sequelize } = require('../models');
const { Op, QueryTypes } = require('sequelize');
const { normalizarTelefono, esTelefonoValido } = require('../utils/telefono');
const { normalizarCi } = require('../utils/ci');
const { errorConEstado } = require('../utils/orderUtils');

// Lo único que se escribe por POST y PUT /clientes. `puntos` NO: el saldo lo cambia solo puntosService,
// junto con su movimiento en el historial (#164); si no, cualquiera con clientes.gestionar podría
// regalar Dragomonedas sin que quede registrado.
const CAMPOS_EDITABLES = ['nombre', 'ci', 'telefono'];

// Teléfono normalizado (#164): solo dígitos, sin el 591. Un número = un cliente vigente (índice único
// cliente_telefono_unico): el duplicado lo responde errorHandler como 409, también si dos pedidos
// llegan a la vez (una comprobación antes de guardar no alcanzaría).
// CI normalizado (#274): sin espacios y en mayúsculas (utils/ci.js). Un CI = un cliente vigente, con
// la misma regla: índice único cliente_ci_unico y 409 desde errorHandler.
function prepararDatos(datos = {}) {
    const limpios = {};
    for (const campo of CAMPOS_EDITABLES) {
        if (Object.prototype.hasOwnProperty.call(datos, campo)) limpios[campo] = datos[campo];
    }
    if (Object.prototype.hasOwnProperty.call(limpios, 'telefono')) {
        const original = limpios.telefono;
        if (typeof original === 'string' && original.length > 20) {
            throw errorConEstado(400, 'El teléfono puede tener como máximo 20 caracteres.');
        }
        const telefono = normalizarTelefono(original);
        if (telefono !== null && !esTelefonoValido(telefono)) {
            throw errorConEstado(
                400,
                'El teléfono tiene que ser un número de 7 a 15 dígitos (se aceptan espacios, guiones y el prefijo +591).'
            );
        }
        limpios.telefono = telefono;
    }
    if (Object.prototype.hasOwnProperty.call(limpios, 'ci')) limpios.ci = normalizarCi(limpios.ci);
    return limpios;
}

async function crearCliente(datos) {
    return await Cliente.create(prepararDatos(datos), { fields: CAMPOS_EDITABLES });
}

async function listarClientes(busqueda = '') {
    const opciones = { order: [['nombre', 'ASC']] };

    if (busqueda) {
        const patron = `%${String(busqueda).replace(/[\\%_]/g, '\\$&')}%`;
        opciones.where = {
            [Op.or]: [{ nombre: { [Op.iLike]: patron } }, { ci: { [Op.iLike]: patron } }]
        };
    }

    return await Cliente.findAll(opciones);
}

async function obtenerCliente(id) {
    return await Cliente.findByPk(id);
}

async function actualizarCliente(id, datos) {
    const limpios = prepararDatos(datos);
    const cliente = await Cliente.findByPk(id);
    if (!cliente) return null;
    return await cliente.update(limpios, { fields: CAMPOS_EDITABLES });
}

// ⚠ Un cliente con Dragomonedas no se borra (D10 del plan de puntos, valor de prueba): un borrado por
// error haría perder sus puntos sin que nadie lo note. Se bloquea la fila: una asignación al mismo
// cliente (que también la bloquea) espera, y no se cuela entre la comprobación y el borrado.
async function eliminarCliente(id) {
    return sequelize.transaction(async (t) => {
        const cliente = await Cliente.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
        if (!cliente) return null;
        if (cliente.puntos > 0) {
            const error = errorConEstado(
                409,
                `El cliente tiene ${cliente.puntos} ${cliente.puntos === 1 ? 'Dragomoneda' : 'Dragomonedas'}: no se puede borrar mientras tenga saldo.`
            );
            error.datos = { codigo: 'CLIENTE_CON_PUNTOS' };
            throw error;
        }
        // #249 (D5): con 0 monedas pero con un canje en una orden abierta, quitar ese descuento le devolvería
        // las monedas a un cliente borrado. Con el cliente bloqueado, ningún canje ni devolución suya está
        // en curso.
        const [{ canjes }] = await sequelize.query(
            `SELECT count(*)::int AS canjes
             FROM movimiento_puntos m
             JOIN operacion_puntos op ON op.id = m.operacion_id AND op.tipo = 'CANJE'
             JOIN descuento d ON d.id = op.descuento_id AND d."deletedAt" IS NULL
             JOIN orden_descuento od ON od.descuento_id = d.id AND od."deletedAt" IS NULL
             JOIN orden o ON o.id = od.orden_id AND o."deletedAt" IS NULL AND o.finalizado = false
             WHERE m.cliente_id = :clienteId
               AND NOT EXISTS (SELECT 1 FROM movimiento_puntos r WHERE r.revierte_a = m.id)`,
            { replacements: { clienteId: cliente.id }, type: QueryTypes.SELECT, transaction: t }
        );
        if (canjes > 0) {
            const error = errorConEstado(
                409,
                'El cliente tiene un canje de Dragomonedas en una orden abierta: quita ese descuento o cobra la orden antes de borrarlo.'
            );
            error.datos = { codigo: 'CLIENTE_CON_CANJE', canjes };
            throw error;
        }
        await cliente.destroy({ transaction: t });
        return true;
    });
}

module.exports = {
    crearCliente,
    listarClientes,
    obtenerCliente,
    actualizarCliente,
    eliminarCliente
};
