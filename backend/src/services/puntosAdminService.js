'use strict';

const { QueryTypes, Transaction } = require('sequelize');
const { Cliente, sequelize } = require('../models');
const { fechaLocal, inicioDelDia, finDelDia } = require('../utils/fechas');
const { errorConEstado } = require('../utils/orderUtils');
const { escribirCelular, normalizarTelefono } = require('../utils/telefono');

const POR_PAGINA = 20;
const TIPOS = ['ASIGNACION', 'AJUSTE', 'CARGA_MASIVA', 'REVERSION', 'CANJE'];
// #249: un CANJE (o la devolución de uno) trae su descuento y la orden de ese descuento
const ORDEN_DEL_DESCUENTO = `(SELECT od.orden_id FROM orden_descuento od WHERE od.descuento_id = o.descuento_id
                             ORDER BY od.orden_id LIMIT 1)`;
const CAMPOS_CLIENTE = ['id', 'telefono', 'nombre', 'puntos'];

function enteroPositivo(valor, campo, maximo = 2147483647) {
    const numero = Number(valor);
    if (typeof valor !== 'string' || !/^\d+$/.test(valor) || numero < 1 || numero > maximo) {
        throw errorConEstado(400, `${campo} debe ser un entero positivo válido.`);
    }
    return numero;
}

function texto(valor = '', campo) {
    if (typeof valor !== 'string' || valor.includes('\0')) throw errorConEstado(400, `${campo} inválido.`);
    return valor.trim();
}

const numeroPagina = (pagina = '1') => enteroPositivo(pagina, 'pagina');

async function paginar(consulta, bind, pagina, transaction) {
    // El total y las filas se leen en la misma consulta, incluso al pedir una página vacía.
    const [resultado] = await sequelize.query(
        `WITH resultados AS (${consulta}), pagina AS (
            SELECT * FROM resultados ORDER BY fecha DESC, id DESC LIMIT $limite OFFSET $offset
        )
        SELECT (SELECT count(*) FROM resultados) AS total,
               COALESCE(json_agg(pagina ORDER BY fecha DESC, id DESC), '[]') AS filas
        FROM pagina`,
        {
            bind: { ...bind, limite: POR_PAGINA, offset: (pagina - 1) * POR_PAGINA },
            type: QueryTypes.SELECT,
            transaction
        }
    );
    return { pagina, total: Number(resultado.total), filas: resultado.filas };
}

// Una fila con `telefono`, con el número como se escribe en las Dragomonedas (#392)
const conNumero = (fila) => ({ ...fila, telefono: escribirCelular(fila.telefono) });

async function listarClientes({ busqueda, pagina }) {
    const buscado = texto(busqueda, 'busqueda');
    const { filas, ...paginacion } = await paginar(
        `SELECT c.id, c.telefono, c.nombre, c.puntos, max(m."createdAt") AS fecha
         FROM cliente c JOIN movimiento_puntos m ON m.cliente_id = c.id
         WHERE c."deletedAt" IS NULL AND (
             strpos(c.telefono, $telefono::text) > 0 OR
             strpos(lower(c.nombre), lower($busqueda)) > 0 OR $busqueda = ''
         )
         GROUP BY c.id`,
        // El número se busca como se guarda: "+54 9 11" o "7123 4567" también lo encuentran
        { busqueda: buscado, telefono: normalizarTelefono(buscado) || null },
        numeroPagina(pagina)
    );
    const clientes = filas.map(({ fecha, ...cliente }) => ({ ...conNumero(cliente), ultima_actividad: fecha }));
    return { ...paginacion, clientes };
}

async function listarMovimientos(id, { pagina }) {
    const clienteId = enteroPositivo(id, 'id');
    const paginaActual = numeroPagina(pagina);
    return sequelize.transaction(
        { isolationLevel: Transaction.ISOLATION_LEVELS.REPEATABLE_READ },
        async (transaction) => {
            const cliente = await Cliente.findByPk(clienteId, { attributes: CAMPOS_CLIENTE, transaction });
            if (!cliente) throw errorConEstado(404, 'El cliente no existe.');
            const { filas, ...paginacion } = await paginar(
                `SELECT m.id, m."createdAt" AS fecha, o.tipo, m.puntos, m.saldo_resultante,
                    e.nombre AS empleado, o.cobro_id, o.motivo, m.revierte_a,
                    o.descuento_id, ${ORDEN_DEL_DESCUENTO} AS orden_id,
                    EXISTS (SELECT 1 FROM movimiento_puntos r WHERE r.revierte_a = m.id) AS revertido
             FROM movimiento_puntos m JOIN operacion_puntos o ON o.id = m.operacion_id
             LEFT JOIN empleado e ON e.id = o.registrado_por
             WHERE m.cliente_id = $clienteId`,
                { clienteId },
                paginaActual,
                transaction
            );
            return { cliente: conNumero(cliente.get()), ...paginacion, movimientos: filas };
        }
    );
}

function rangoDeFechas(desde, hasta) {
    const diaInicial = texto(desde, 'desde');
    const diaFinal = texto(hasta, 'hasta');
    if (!diaInicial && !diaFinal) return { inicio: null, fin: null };
    if (!diaInicial || !diaFinal) throw errorConEstado(400, 'Indique las dos fechas del rango (desde y hasta).');
    const inicio = inicioDelDia(diaInicial);
    const fin = finDelDia(diaFinal);
    if (fechaLocal(inicio) !== diaInicial || fechaLocal(fin) !== diaFinal) {
        throw errorConEstado(400, 'El rango contiene una fecha inválida.');
    }
    if (inicio > fin) throw errorConEstado(400, 'La fecha "desde" es posterior a la fecha "hasta".');
    return { inicio, fin };
}

async function listarOperaciones({ desde, hasta, empleado_id: empleadoId, tipo, pagina }) {
    const tipoFiltro = texto(tipo, 'tipo');
    if (tipoFiltro && !TIPOS.includes(tipoFiltro)) throw errorConEstado(400, 'Tipo de operación inválido.');
    const { filas, ...paginacion } = await paginar(
        `SELECT o.id, o."createdAt" AS fecha, o.tipo, e.nombre AS empleado, o.cobro_id, o.motivo,
                o.descuento_id, ${ORDEN_DEL_DESCUENTO} AS orden_id
         FROM operacion_puntos o LEFT JOIN empleado e ON e.id = o.registrado_por
         WHERE ($inicio::timestamptz IS NULL OR o."createdAt" BETWEEN $inicio AND $fin)
           AND ($empleado::integer IS NULL OR o.registrado_por = $empleado)
           AND ($tipo = '' OR o.tipo = $tipo)`,
        {
            ...rangoDeFechas(desde, hasta),
            empleado: empleadoId === undefined || empleadoId === '' ? null : enteroPositivo(empleadoId, 'empleado_id'),
            tipo: tipoFiltro
        },
        numeroPagina(pagina)
    );
    // Alimenta el filtro con los autores del historial, incluidos los empleados dados de baja.
    const empleados = await sequelize.query(
        `SELECT e.id, e.nombre FROM empleado e
         WHERE EXISTS (SELECT 1 FROM operacion_puntos o WHERE o.registrado_por = e.id)
         ORDER BY e.nombre, e.id`,
        { type: QueryTypes.SELECT }
    );
    if (filas.length === 0) return { ...paginacion, empleados, operaciones: [] };

    const lineas = await sequelize.query(
        `SELECT m.operacion_id, c.telefono, m.puntos
         FROM movimiento_puntos m JOIN cliente c ON c.id = m.cliente_id
         WHERE m.operacion_id = ANY($ids::integer[]) ORDER BY m.id`,
        { bind: { ids: filas.map(({ id }) => id) }, type: QueryTypes.SELECT }
    );
    const porOperacion = new Map(filas.map(({ id }) => [id, []]));
    for (const { operacion_id: id, ...linea } of lineas) porOperacion.get(id).push(conNumero(linea));
    return {
        ...paginacion,
        empleados,
        operaciones: filas.map((fila) => ({ ...fila, lineas: porOperacion.get(fila.id) }))
    };
}

module.exports = { listarClientes, listarMovimientos, listarOperaciones };
