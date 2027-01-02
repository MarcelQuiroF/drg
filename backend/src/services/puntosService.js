'use strict';

// Dragomonedas, el núcleo (#164; plan de puntos v2, §3 a §5).
//
// - Cada cliente se identifica por su número (cliente.telefono, normalizado y único) y tiene un saldo
//   (cliente.puntos) y un historial (movimiento_puntos) que nunca se edita ni se borra.
// - Toda escritura es una OPERACIÓN (operacion_puntos) con una `clave` que genera el navegador y una
//   `huella` del contenido: si la conexión se corta y el cajero reintenta, la misma clave con lo mismo
//   devuelve el resultado original (200, repetida) y no suma dos veces; con otro contenido, 409.
// - El saldo y su movimiento se escriben en la misma transacción. La base impide un saldo negativo
//   (CHECK cliente_puntos_no_negativos) aunque dos cajas escriban a la vez.
//
// Bloqueos, en el orden de todo el backend: jornada (FOR SHARE) → orden (FOR UPDATE) → mesa(s) →
// cliente(s) por id (FOR UPDATE).
// - La asignación bloquea la MISMA orden que anularCobro: una asignación y una anulación del mismo
//   cobro se esperan, y no se pueden colar puntos en un cobro que se está anulando.
// - Los números nuevos se crean con INSERT … ON CONFLICT DO NOTHING (y no "busco, no existe, creo"):
//   si dos cajas crean el mismo número a la vez, la segunda espera a la primera y no falla. Se
//   insertan ordenados por número, así dos operaciones con los mismos números nuevos no se esperan
//   una a la otra.
// - Los clientes se bloquean ordenados por id: dos operaciones que tocan los mismos números en otro
//   orden no quedan en deadlock.
//
// La asignación va en OTRA petición y otra transacción, después del cobro: registrarCobro no se toca,
// y un error en los puntos (un número mal escrito, el tope) nunca deshace un cobro.
//
// El canje (#249, D4 y D5 del plan de #244; ADR-015) es lo contrario: un descuento de la orden más una
// operación CANJE que resta monedas a UN número, en la MISMA transacción (la de ordenService.canjear).
// Lo canjeado vive mientras viva su descuento: quitarlo o borrar la orden devuelve las monedas con una
// REVERSION (devolverCanjes). Un CANJE no se revierte desde el historial del administrador (ES_CANJE).

const crypto = require('crypto');
const { UniqueConstraintError } = require('sequelize');
const { Cliente, Cobro, OperacionPuntos, MovimientoPuntos, sequelize } = require('../models');
const configuracionService = require('./configuracionService');
const { CATALOGO: CATALOGO_CONFIGURACION } = require('../config/configuracion');
const { bloquearDiaAbierto } = require('../utils/jornada');
const { bloquearOrden, errorConEstado } = require('../utils/orderUtils');
const { leerCelular, telefonoGuardado, escribirCelular, AYUDA_CELULAR } = require('../utils/telefono');
const { tienePermiso } = require('../config/permisos');
const { aBs, textoBs } = require('../utils/dinero');

const TIPO = Object.freeze({
    ASIGNACION: 'ASIGNACION',
    AJUSTE: 'AJUSTE',
    CARGA_MASIVA: 'CARGA_MASIVA',
    REVERSION: 'REVERSION',
    // #249: monedas que se descuentan como un descuento de la orden (operacion_puntos.descuento_id)
    CANJE: 'CANJE'
});

// Cuántos números se consultan de una vez en POST /puntos/saldos (límite técnico, como el de la carga
// masiva del plan: el diálogo consulta solo los de un cobro)
const MAX_TELEFONOS_SALDO = 50;
// Límite técnico de un ajuste del administrador, para que la columna integer no se desborde. No es una
// regla del negocio: los topes del negocio son los de la configuración.
const MAX_PUNTOS_AJUSTE = 1000000;
const LARGO_MOTIVO = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Topes de la asignación (configuracion). ⚠ Valores de prueba, pendientes del dueño (P-24).
const CLAVES_TOPES = { porNumero: 'puntos_max_por_numero', numeros: 'puntos_max_numeros' };

// Si un cliente desaparece entre crearlo y bloquearlo (lo borró otro empleado justo en ese momento),
// se vuelve a intentar. Con tres intentos alcanza: hace falta un borrado nuevo en cada vuelta.
const INTENTOS_BLOQUEO = 3;

// Cuántos Bs vale una Dragomoneda al canjearla (#382). ⚠ Valor de prueba (P-43).
const CLAVE_VALOR = 'puntos_valor_bs';
// ⚠ Si una orden con entrada por persona da y acepta Dragomonedas (P-45). Apagado por defecto.
const CLAVE_MODO_ENTRADA = 'puntos_canje_modo_entrada';

const textoDragomonedas = (n) => `${n} ${n === 1 ? 'Dragomoneda' : 'Dragomonedas'}`;

function errorConCodigo(status, mensaje, codigo, datos = {}) {
    const error = errorConEstado(status, mensaje);
    error.datos = { codigo, ...datos };
    return error;
}

// ---------------------------------------------------------------------------------------------
// Validación de lo que llega
// ---------------------------------------------------------------------------------------------

function leerClave(clave) {
    if (typeof clave !== 'string' || !UUID.test(clave)) {
        throw errorConEstado(
            400,
            'Falta la clave de la operación (un UUID que genera la pantalla al abrir el diálogo).'
        );
    }
    return clave.toLowerCase();
}

function leerId(valor, nombre) {
    const id = Number(valor);
    if (!Number.isSafeInteger(id) || id <= 0) throw errorConEstado(400, `El id ${nombre} no es válido.`);
    return id;
}

// Un entero: número o texto con un número ("10"), nunca true, '' ni 1.5
function leerEntero(valor) {
    if (typeof valor === 'boolean' || valor === null || valor === undefined || valor === '') return null;
    const numero = Number(valor);
    return Number.isSafeInteger(numero) ? numero : null;
}

function leerMotivo(motivo) {
    const texto = typeof motivo === 'string' ? motivo.trim() : '';
    if (texto === '') throw errorConEstado(400, 'Falta el motivo.');
    if (texto.length > LARGO_MOTIVO) {
        throw errorConEstado(400, `El motivo puede tener como máximo ${LARGO_MOTIVO} caracteres.`);
    }
    return texto;
}

// El número como se guarda en cliente.telefono. Boliviano, o extranjero con + (#392, utils/telefono.js). Hacia
// afuera (respuestas y mensajes) se escribe con escribirCelular.
function leerTelefono(valor) {
    const celular = leerCelular(valor);
    if (celular === null) {
        throw errorConCodigo(400, `El número "${valor ?? ''}" no sirve: escribe ${AYUDA_CELULAR}.`, 'NUMERO_INVALIDO');
    }
    return telefonoGuardado(celular);
}

// Líneas de una asignación: [{ telefono, puntos }], ordenadas por número y sin números repetidos
function leerLineas(lineas) {
    if (!Array.isArray(lineas) || lineas.length === 0) {
        throw errorConEstado(400, 'Falta la lista de números con sus Dragomonedas ("lineas").');
    }
    const vistas = new Set();
    const limpias = lineas.map((linea) => {
        const telefono = leerTelefono(linea?.telefono);
        if (vistas.has(telefono)) {
            throw errorConEstado(
                400,
                `El número ${escribirCelular(telefono)} está dos veces: júntalo en una sola línea.`
            );
        }
        vistas.add(telefono);
        const puntos = leerEntero(linea?.puntos);
        if (puntos === null || puntos < 1) {
            throw errorConEstado(
                400,
                `Las Dragomonedas del número ${escribirCelular(telefono)} tienen que ser un entero mayor que 0.`
            );
        }
        return { telefono, puntos };
    });
    return limpias.sort((a, b) => a.telefono.localeCompare(b.telefono));
}

// SHA-256 del contenido normalizado: dos reintentos con lo mismo tienen la misma huella
const huellaDe = (contenido) => crypto.createHash('sha256').update(JSON.stringify(contenido)).digest('hex');

// ---------------------------------------------------------------------------------------------
// Resultado de una operación
// ---------------------------------------------------------------------------------------------

async function leerResultado(operacionId, transaction) {
    const operacion = await OperacionPuntos.findByPk(operacionId, {
        include: [
            {
                model: MovimientoPuntos,
                as: 'movimientos',
                include: [{ model: Cliente, attributes: ['id', 'telefono'], paranoid: false }]
            }
        ],
        order: [[{ model: MovimientoPuntos, as: 'movimientos' }, 'id', 'ASC']],
        transaction
    });
    return {
        operacion: {
            id: operacion.id,
            clave: operacion.clave,
            tipo: operacion.tipo,
            cobro_id: operacion.cobro_id,
            descuento_id: operacion.descuento_id,
            motivo: operacion.motivo,
            registrado_por: operacion.registrado_por,
            createdAt: operacion.createdAt
        },
        lineas: operacion.movimientos.map((m) => ({
            movimiento_id: m.id,
            cliente_id: m.cliente_id,
            telefono: escribirCelular(m.Cliente?.telefono),
            puntos: m.puntos,
            saldo: m.saldo_resultante,
            revierte_a: m.revierte_a
        }))
    };
}

// ---------------------------------------------------------------------------------------------
// Idempotencia
// ---------------------------------------------------------------------------------------------

// Si la clave ya se usó: con la misma huella y el mismo empleado es un reintento (devuelve lo que se
// hizo, sin sumar nada); con otra cosa, 409.
async function buscarRepetida(clave, huella, empleadoId, transaction) {
    const operacion = await OperacionPuntos.findOne({ where: { clave }, transaction });
    if (!operacion) return null;
    if (operacion.huella !== huella || operacion.registrado_por !== (empleadoId ?? null)) {
        throw errorConCodigo(
            409,
            'Esa clave ya se usó para otra operación de Dragomonedas: cierra la ventana y ábrela de nuevo.',
            'CLAVE_USADA'
        );
    }
    return { ...(await leerResultado(operacion.id, transaction)), repetida: true };
}

/**
 * Corre `trabajo(t, revisar)` en una transacción, con la idempotencia de la clave:
 * 1. Antes de bloquear nada, busca la clave: un reintento de algo ya guardado responde enseguida (aunque
 *    después se haya cerrado el día o anulado el cobro).
 * 2. `revisar(t)` la vuelve a buscar DESPUÉS de los bloqueos: si el original estaba en curso, el
 *    reintento esperó en el mismo bloqueo y ahora lo ve.
 * 3. Si aun así dos llegan juntos, el UNIQUE de la clave hace fallar al segundo: se atrapa y se
 *    responde como en el paso 1.
 */
async function conIdempotencia(clave, huella, empleadoId, trabajo) {
    const revisar = (t) => buscarRepetida(clave, huella, empleadoId, t);
    try {
        return await sequelize.transaction(async (t) => (await revisar(t)) || trabajo(t, revisar));
    } catch (error) {
        if (error instanceof UniqueConstraintError && error.parent?.constraint === 'operacion_puntos_clave_unica') {
            const repetida = await sequelize.transaction((t) => revisar(t));
            if (repetida) return repetida;
        }
        throw error;
    }
}

// ---------------------------------------------------------------------------------------------
// Bloqueos y escritura
// ---------------------------------------------------------------------------------------------

/**
 * Bloquea (FOR UPDATE, por id) los clientes vigentes de esos números. Con `crear`, antes crea los que
 * no existen (sin nombre y con 0 puntos) con INSERT … ON CONFLICT DO NOTHING.
 * @returns {Map<string, object>} número → cliente bloqueado (sin los que no existen, si no se crean)
 */
async function bloquearClientes(telefonos, transaction, { crear }) {
    const ordenados = [...new Set(telefonos)].sort();
    for (let intento = 0; intento < INTENTOS_BLOQUEO; intento++) {
        if (crear) {
            const filas = ordenados.map((_, i) => `(:t${i}, 0, now(), now())`).join(', ');
            const replacements = Object.fromEntries(ordenados.map((tel, i) => [`t${i}`, tel]));
            await sequelize.query(
                `INSERT INTO cliente (telefono, puntos, "createdAt", "updatedAt") VALUES ${filas}
                 ON CONFLICT (telefono) WHERE "deletedAt" IS NULL AND telefono IS NOT NULL DO NOTHING`,
                { replacements, transaction }
            );
        }
        const clientes = await Cliente.findAll({
            where: { telefono: ordenados },
            order: [['id', 'ASC']],
            lock: transaction.LOCK.UPDATE,
            transaction
        });
        const porTelefono = new Map(clientes.map((c) => [c.telefono, c]));
        if (!crear || porTelefono.size === ordenados.length) return porTelefono;
    }
    throw errorConEstado(409, 'Otro empleado está cambiando a uno de esos clientes: intenta de nuevo.');
}

/**
 * Guarda la operación y sus movimientos, y actualiza los saldos. Se llama con los clientes ya
 * bloqueados. Si una línea dejaría un saldo negativo, 409 y la transacción se deshace entera.
 * @param {{ clave, huella, tipo, cobroId?, descuentoId?, motivo?, empleadoId }} datos
 * @param {Array<{ cliente, puntos, cobroId?, revierteA? }>} lineas
 */
async function aplicarOperacion(datos, lineas, transaction) {
    const operacion = await OperacionPuntos.create(
        {
            clave: datos.clave,
            huella: datos.huella,
            tipo: datos.tipo,
            cobro_id: datos.cobroId ?? null,
            descuento_id: datos.descuentoId ?? null,
            motivo: datos.motivo ?? null,
            registrado_por: datos.empleadoId ?? null
        },
        { transaction }
    );
    const enOrden = [...lineas].sort((a, b) => a.cliente.id - b.cliente.id);
    for (const linea of enOrden) {
        const saldo = linea.cliente.puntos + linea.puntos;
        if (saldo < 0) {
            throw errorConCodigo(
                409,
                `El número ${escribirCelular(linea.cliente.telefono)} tiene ${textoDragomonedas(linea.cliente.puntos)}: no alcanza para restar ${-linea.puntos}.`,
                'SALDO_INSUFICIENTE',
                { telefono: escribirCelular(linea.cliente.telefono), saldo: linea.cliente.puntos }
            );
        }
        await linea.cliente.update({ puntos: saldo }, { transaction });
        await MovimientoPuntos.create(
            {
                operacion_id: operacion.id,
                cliente_id: linea.cliente.id,
                puntos: linea.puntos,
                saldo_resultante: saldo,
                cobro_id: linea.cobroId ?? null,
                revierte_a: linea.revierteA ?? null
            },
            { transaction }
        );
    }
    return { ...(await leerResultado(operacion.id, transaction)), repetida: false };
}

// Con configuracionService.leer (#230): una sola consulta, valores ya convertidos a número y un error
// visible si falta una clave
async function leerTopes(transaction) {
    const valores = await configuracionService.leer(Object.values(CLAVES_TOPES), { transaction });
    return { porNumero: valores[CLAVES_TOPES.porNumero], numeros: valores[CLAVES_TOPES.numeros] };
}

/**
 * Las reglas de las Dragomonedas para una orden (#382): cuánto vale cada una (centavos), si la orden las da y las
 * acepta, y cuántas recibe como máximo un número (#438). ⚠ Con entrada por persona, no, salvo que el
 * administrador prenda el interruptor (P-45).
 * @returns {Promise<{ valor: number, permitidas: boolean, maxPorNumero: number }>}
 */
async function reglasDeOrden(orden, transaction) {
    const claves = [CLAVE_VALOR, CLAVE_MODO_ENTRADA, CLAVES_TOPES.porNumero];
    const valores = await configuracionService.leer(claves, { transaction });
    return {
        valor: valores[CLAVE_VALOR],
        maxPorNumero: valores[CLAVES_TOPES.porNumero],
        permitidas: orden.modo_juegos !== 'ENTRADA' || valores[CLAVE_MODO_ENTRADA] === 1
    };
}

// ---------------------------------------------------------------------------------------------
// Operaciones
// ---------------------------------------------------------------------------------------------

/**
 * POST /puntos/saldos. El saldo de cada número (0 y `nuevo: true` si todavía no es cliente). Solo lee.
 * Es POST para que los números no queden en la URL ni en los registros del servidor.
 */
async function consultarSaldos(datos = {}) {
    const { telefonos } = datos;
    if (!Array.isArray(telefonos) || telefonos.length === 0 || telefonos.length > MAX_TELEFONOS_SALDO) {
        throw errorConEstado(400, `"telefonos" tiene que ser una lista de 1 a ${MAX_TELEFONOS_SALDO} números.`);
    }
    const numeros = [...new Set(telefonos.map(leerTelefono))];
    const clientes = await Cliente.findAll({ where: { telefono: numeros }, attributes: ['telefono', 'puntos'] });
    const porTelefono = new Map(clientes.map((c) => [c.telefono, c]));
    return {
        saldos: numeros.map((telefono) => ({
            telefono: escribirCelular(telefono),
            puntos: porTelefono.get(telefono)?.puntos ?? 0,
            nuevo: !porTelefono.has(telefono)
        }))
    };
}

/**
 * POST /puntos/asignaciones. Suma puntos a uno o varios números después de un cobro.
 * - Solo un cobro vigente (no anulado: 404) del día abierto (409 DIA_CERRADO o COBRO_DE_DIA_CERRADO).
 * - Un número recibe una sola vez por cobro (409 NUMERO_YA_RECIBIO; índice único en la base).
 * - ⚠ Una orden con entrada por persona no da Dragomonedas (P-45, #382): 409 ORDEN_EN_MODO_ENTRADA.
 * - ⚠ Topes de la configuración (P-24): números por cobro y puntos por número (400).
 */
async function asignar(datos = {}, empleadoId) {
    const clave = leerClave(datos.clave);
    const cobroId = leerId(datos.cobro_id, 'del cobro');
    const lineas = leerLineas(datos.lineas);
    const huella = huellaDe({ tipo: TIPO.ASIGNACION, cobro_id: cobroId, lineas });

    return conIdempotencia(clave, huella, empleadoId, async (t, revisar) => {
        const jornada = await bloquearDiaAbierto(t);
        const previo = await Cobro.findByPk(cobroId, { transaction: t });
        if (!previo) throw errorConEstado(404, 'El cobro no existe o está anulado.');
        const orden = await bloquearOrden(previo.orden_id, t, { abierta: false });

        const repetida = await revisar(t);
        if (repetida) return repetida;

        // Se vuelve a leer con la orden bloqueada: si una anulación terminó mientras se esperaba, ya no está
        const cobro = await Cobro.findByPk(cobroId, { transaction: t });
        if (!cobro) throw errorConEstado(404, 'El cobro no existe o está anulado.');
        if (new Date(cobro.fecha) < new Date(jornada.abierta_en)) {
            throw errorConCodigo(
                409,
                'El cobro es de un día ya cerrado: las Dragomonedas de ese cobro las corrige el administrador con un ajuste.',
                'COBRO_DE_DIA_CERRADO'
            );
        }

        if (!(await reglasDeOrden(orden, t)).permitidas) {
            throw errorConCodigo(
                409,
                'Esa orden cobró los juegos con entrada por persona: no suma Dragomonedas.',
                'ORDEN_EN_MODO_ENTRADA'
            );
        }

        const topes = await leerTopes(t);
        if (lineas.length > topes.numeros) {
            throw errorConCodigo(
                400,
                `Se pueden dar Dragomonedas a ${topes.numeros} números por cobro como máximo.`,
                'TOPE_DE_NUMEROS',
                { tope: topes.numeros }
            );
        }
        const pasada = lineas.find((l) => l.puntos > topes.porNumero);
        if (pasada) {
            throw errorConCodigo(
                400,
                `Se pueden dar ${topes.porNumero} Dragomonedas por número como máximo (para el ${escribirCelular(pasada.telefono)} escribiste ${pasada.puntos}).`,
                'TOPE_DE_PUNTOS',
                { tope: topes.porNumero }
            );
        }

        const clientes = await bloquearClientes(
            lineas.map((l) => l.telefono),
            t,
            { crear: true }
        );
        // Con la orden bloqueada, ninguna otra asignación de este cobro puede estar en curso
        const yaRecibieron = await MovimientoPuntos.findAll({
            where: { cobro_id: cobro.id, cliente_id: [...clientes.values()].map((c) => c.id) },
            include: [{ model: Cliente, attributes: ['telefono'], paranoid: false }],
            transaction: t
        });
        if (yaRecibieron.length > 0) {
            const numeros = yaRecibieron.map((m) => escribirCelular(m.Cliente.telefono)).sort();
            throw errorConCodigo(
                409,
                `Ya se dieron Dragomonedas en este cobro a: ${numeros.join(', ')}.`,
                'NUMERO_YA_RECIBIO',
                { telefonos: numeros }
            );
        }

        return aplicarOperacion(
            { clave, huella, tipo: TIPO.ASIGNACION, cobroId: cobro.id, empleadoId },
            lineas.map((l) => ({ cliente: clientes.get(l.telefono), puntos: l.puntos, cobroId: cobro.id })),
            t
        );
    });
}

/**
 * POST /puntos/ajustes (administrador). Suma o resta puntos a un número, con un motivo. No pide el
 * día abierto: con él se corrigen, por ejemplo, los puntos de un cobro de un día ya cerrado.
 * Restar más de lo que tiene: 409 SALDO_INSUFICIENTE y no cambia nada.
 */
async function ajustar(datos = {}, empleadoId) {
    const clave = leerClave(datos.clave);
    const telefono = leerTelefono(datos.telefono);
    const puntos = leerEntero(datos.puntos);
    if (puntos === null || puntos === 0 || Math.abs(puntos) > MAX_PUNTOS_AJUSTE) {
        throw errorConEstado(
            400,
            `Las Dragomonedas del ajuste tienen que ser un entero distinto de 0 (hasta ${MAX_PUNTOS_AJUSTE}, con signo).`
        );
    }
    const motivo = leerMotivo(datos.motivo);
    const huella = huellaDe({ tipo: TIPO.AJUSTE, telefono, puntos, motivo });

    return conIdempotencia(clave, huella, empleadoId, async (t, revisar) => {
        // Restar a un número que no es cliente no crea un cliente: no hay saldo de dónde restar
        const clientes = await bloquearClientes([telefono], t, { crear: puntos > 0 });
        const repetida = await revisar(t);
        if (repetida) return repetida;
        const cliente = clientes.get(telefono);
        if (!cliente) {
            throw errorConCodigo(
                409,
                `El número ${escribirCelular(telefono)} no tiene Dragomonedas: no hay de dónde restar.`,
                'SALDO_INSUFICIENTE',
                { telefono: escribirCelular(telefono), saldo: 0 }
            );
        }
        return aplicarOperacion({ clave, huella, tipo: TIPO.AJUSTE, motivo, empleadoId }, [{ cliente, puntos }], t);
    });
}

/**
 * POST /puntos/movimientos/:id/reversion (administrador). Deshace un movimiento con otro de signo
 * contrario que apunta a él (por ejemplo, un número mal escrito). Un movimiento se revierte una sola
 * vez, y una reversión no se revierte. Si el cliente ya no tiene los puntos, 409 SALDO_INSUFICIENTE.
 */
async function revertirMovimiento(movimientoId, datos = {}, empleadoId) {
    const id = leerId(movimientoId, 'del movimiento');
    const clave = leerClave(datos.clave);
    const motivo = leerMotivo(datos.motivo);
    const huella = huellaDe({ tipo: TIPO.REVERSION, movimiento_id: id, motivo });

    return conIdempotencia(clave, huella, empleadoId, async (t, revisar) => {
        const movimiento = await MovimientoPuntos.findByPk(id, { transaction: t });
        if (!movimiento) throw errorConEstado(404, 'El movimiento no existe.');
        const cliente = await Cliente.findByPk(movimiento.cliente_id, {
            transaction: t,
            lock: t.LOCK.UPDATE,
            paranoid: false
        });

        const repetida = await revisar(t);
        if (repetida) return repetida;

        if (movimiento.revierte_a !== null) {
            throw errorConCodigo(409, 'Ese movimiento ya es una reversión: no se revierte.', 'ES_REVERSION');
        }
        // #249 (D5): lo canjeado vive con su descuento. Revertir el CANJE solo devolvería las monedas y el
        // descuento seguiría en la orden: el cliente tendría las dos cosas. Se quita el descuento.
        const operacion = await OperacionPuntos.findByPk(movimiento.operacion_id, { transaction: t });
        if (operacion.tipo === TIPO.CANJE) {
            throw errorConCodigo(
                409,
                'Ese movimiento es un canje: para devolver las monedas, quita su descuento de la orden.',
                'ES_CANJE',
                { descuento_id: operacion.descuento_id }
            );
        }
        // Con el cliente bloqueado: toda reversión bloquea antes al cliente, así que nadie la está haciendo
        const reversion = await MovimientoPuntos.findOne({ where: { revierte_a: movimiento.id }, transaction: t });
        if (reversion) {
            throw errorConCodigo(409, 'Ese movimiento ya se revirtió.', 'YA_REVERTIDO', {
                reversion_id: reversion.id
            });
        }
        if (cliente.deletedAt) throw errorConEstado(409, 'El cliente de ese movimiento está borrado.');

        return aplicarOperacion(
            { clave, huella, tipo: TIPO.REVERSION, motivo, empleadoId },
            [{ cliente, puntos: -movimiento.puntos, revierteA: movimiento.id }],
            t
        );
    });
}

/**
 * Revierte los puntos de un cobro que se anula. La llama anularCobro DENTRO de su transacción, después
 * de sus bloqueos (jornada → orden → mesa): o se anulan el cobro y sus puntos, o ninguno de los dos.
 *
 * No puede hacer fallar la anulación por el saldo: si el cliente ya tiene menos puntos de los que
 * recibió en el cobro (por un ajuste), se revierte solo lo que tiene, aunque sea 0, y la diferencia
 * queda a la vista en el historial. Un saldo de puntos nunca bloquea una corrección de dinero.
 * @returns {object|null} la operación de reversión, o null si el cobro no tenía puntos sin revertir
 */
async function revertirDeCobro(cobroId, empleadoId, transaction) {
    const asignados = await MovimientoPuntos.findAll({
        where: { cobro_id: cobroId },
        order: [['id', 'ASC']],
        transaction
    });
    if (asignados.length === 0) return null;

    const clientes = await Cliente.findAll({
        where: { id: [...new Set(asignados.map((m) => m.cliente_id))] },
        order: [['id', 'ASC']],
        lock: transaction.LOCK.UPDATE,
        paranoid: false,
        transaction
    });
    // Se lee con los clientes bloqueados: una reversión manual de una de estas líneas ya terminó o espera
    const revertidos = new Set(
        (
            await MovimientoPuntos.findAll({
                where: { revierte_a: asignados.map((m) => m.id) },
                attributes: ['revierte_a'],
                transaction
            })
        ).map((m) => m.revierte_a)
    );
    const pendientes = asignados.filter((m) => !revertidos.has(m.id));
    if (pendientes.length === 0) return null;

    const porId = new Map(clientes.map((c) => [c.id, c]));
    const lineas = pendientes.map((m) => {
        const cliente = porId.get(m.cliente_id);
        return { cliente, puntos: 0 - Math.min(m.puntos, cliente.puntos), revierteA: m.id };
    });
    const huella = huellaDe({
        tipo: TIPO.REVERSION,
        cobro_id: cobroId,
        lineas: lineas.map((l) => [l.revierteA, l.puntos])
    });
    return aplicarOperacion(
        { clave: crypto.randomUUID(), huella, tipo: TIPO.REVERSION, cobroId, empleadoId },
        lineas,
        transaction
    );
}

// ---------------------------------------------------------------------------------------------
// #249: canje de Dragomonedas como descuento (D4 y D5 del plan de #244; ADR-015)
// ---------------------------------------------------------------------------------------------

/**
 * Valida el número y las monedas de un canje (400). ⚠ Sin tope: solo el saldo (D11, P-44); el límite de
 * MAX_PUNTOS_AJUSTE es técnico, para que la columna integer no se desborde.
 * @returns {{ telefono: string, puntos: number }} puntos > 0: las monedas que se descuentan
 */
function leerCanje({ telefono, puntos } = {}) {
    const numero = leerTelefono(telefono);
    const monedas = leerEntero(puntos);
    if (monedas === null || monedas < 1 || monedas > MAX_PUNTOS_AJUSTE) {
        throw errorConEstado(400, `Las Dragomonedas del canje tienen que ser un entero de 1 a ${MAX_PUNTOS_AJUSTE}.`);
    }
    return { telefono: numero, puntos: monedas };
}

/**
 * Cuánto descuenta un canje (#382): monedas × valor, sin pasar de lo que queda (del ítem o de la cuenta). Todo en
 * centavos. ⚠ Valores de prueba (P-43, P-44): las monedas no se parten y no se da vuelto, así que con una moneda de
 * 20 Bs en un juego de 15 Bs `sobra` es 5 Bs, y quien llama lo avisa antes de aplicarlo. Con más monedas de las que
 * hacen falta, 409 MONEDAS_DE_MAS: el cliente gastaría una moneda entera a cambio de nada.
 * @returns {{ monto: number, sobra: number }}
 */
function descuentoDelCanje(puntos, valor, queda) {
    const maximo = Math.ceil(queda / valor);
    if (puntos > maximo) {
        throw errorConCodigo(
            409,
            maximo === 0
                ? 'No queda nada por descontar con Dragomonedas.'
                : `Son más Dragomonedas de las necesarias: para los ${textoBs(queda)} que quedan alcanza con ${maximo}.`,
            'MONEDAS_DE_MAS',
            { maximo, queda_bs: aBs(queda) }
        );
    }
    const vale = puntos * valor;
    return { monto: Math.min(vale, queda), sobra: Math.max(0, vale - queda) };
}

/**
 * Bloquea (FOR UPDATE) al cliente del canje y revisa que le alcance el saldo. La llama ordenService
 * dentro de la transacción del canje, DESPUÉS de bloquear la jornada y la orden (orden de AGENTS.md).
 * Un número que no es cliente no tiene saldo: 409 SALDO_INSUFICIENTE con saldo 0, y no se crea.
 * Dos canjes del mismo número a la vez se esperan aquí: el segundo lee el saldo ya bajado.
 */
async function bloquearClienteParaCanje(telefono, puntos, transaction) {
    const cliente = (await bloquearClientes([telefono], transaction, { crear: false })).get(telefono);
    const saldo = cliente?.puntos ?? 0;
    if (saldo < puntos) {
        throw errorConCodigo(
            409,
            `El número ${escribirCelular(telefono)} tiene ${textoDragomonedas(saldo)}: no alcanza para canjear ${puntos}.`,
            'SALDO_INSUFICIENTE',
            { telefono: escribirCelular(telefono), saldo }
        );
    }
    return cliente;
}

/**
 * Guarda la operación CANJE del descuento recién creado y resta las monedas. Va en la transacción del
 * canje, con el cliente ya bloqueado (bloquearClienteParaCanje). La clave de la operación es propia: la
 * idempotencia del canje la lleva el descuento (descuento.clave, D6).
 * El motivo no se copia: es el del descuento, que está atado por descuento_id.
 */
async function registrarCanje({ cliente, puntos, descuentoId, empleadoId }, transaction) {
    const resultado = await aplicarOperacion(
        {
            clave: crypto.randomUUID(),
            huella: huellaDe({ tipo: TIPO.CANJE, descuento_id: descuentoId, cliente_id: cliente.id, puntos }),
            tipo: TIPO.CANJE,
            descuentoId,
            empleadoId
        },
        [{ cliente, puntos: -puntos }],
        transaction
    );
    return canjeDeResultado(resultado);
}

// { operacion_id, telefono, puntos (las monedas canjeadas, positivas), saldo (el que dejó el canje) }
function canjeDeResultado({ operacion, lineas: [linea] }) {
    return { operacion_id: operacion.id, telefono: linea.telefono, puntos: -linea.puntos, saldo: linea.saldo };
}

/**
 * El canje de un descuento, si tiene (para responder un reintento): lo mismo que registrarCanje.
 * @returns {Promise<object|null>}
 */
async function canjeDeDescuento(descuentoId, transaction) {
    const operacion = await OperacionPuntos.findOne({
        where: { tipo: TIPO.CANJE, descuento_id: descuentoId },
        attributes: ['id'],
        transaction
    });
    return operacion ? canjeDeResultado(await leerResultado(operacion.id, transaction)) : null;
}

// Los descuentos de la lista que tienen un canje (para pedir el permiso antes de quitarlos)
async function descuentosConCanje(descuentoIds, transaction) {
    if (descuentoIds.length === 0) return [];
    const canjes = await OperacionPuntos.findAll({
        where: { tipo: TIPO.CANJE, descuento_id: descuentoIds },
        attributes: ['descuento_id'],
        transaction
    });
    return canjes.map((c) => c.descuento_id);
}

/**
 * El canje de cada uno de esos descuentos, para mostrarlo (#251): Map descuento_id → { telefono, puntos }
 * (las monedas canjeadas, positivas). Solo lee: no bloquea nada. Los descuentos sin canje no aparecen.
 * @returns {Promise<Map<number, {telefono: string|null, puntos: number}>>}
 */
async function canjesDeDescuentos(descuentoIds, transaction) {
    const canjes = new Map();
    if (descuentoIds.length === 0) return canjes;
    const operaciones = await OperacionPuntos.findAll({
        where: { tipo: TIPO.CANJE, descuento_id: descuentoIds },
        include: [
            {
                model: MovimientoPuntos,
                as: 'movimientos',
                include: [{ model: Cliente, attributes: ['telefono'], paranoid: false }]
            }
        ],
        transaction
    });
    for (const operacion of operaciones) {
        const [movimiento] = operacion.movimientos;
        if (!movimiento) continue;
        canjes.set(operacion.descuento_id, {
            telefono: escribirCelular(movimiento.Cliente?.telefono),
            puntos: -movimiento.puntos
        });
    }
    return canjes;
}

/**
 * Devuelve las monedas de los canjes de esos descuentos, con una REVERSION por descuento (con su
 * descuento_id y `revierte_a` al movimiento del canje). La llaman removerDescuento y eliminarOrden
 * DENTRO de su transacción, con la orden ya bloqueada: el descuento se quita y las monedas vuelven, o
 * ninguna de las dos cosas.
 *
 * Bloquea a los clientes por id (orden de AGENTS.md: orden → cliente). Una devolución suma, así que
 * nunca falla por saldo. Se devuelve también a un cliente borrado (paranoid: false): sus monedas están en
 * el historial, y el descuento se tiene que poder quitar igual. Un canje ya devuelto no se devuelve dos
 * veces (UNIQUE revierte_a; aquí se salta).
 * @returns {Promise<object[]>} las operaciones de devolución
 */
async function devolverCanjes(descuentoIds, empleadoId, transaction) {
    if (descuentoIds.length === 0) return [];
    const canjes = await OperacionPuntos.findAll({
        where: { tipo: TIPO.CANJE, descuento_id: descuentoIds },
        include: [{ model: MovimientoPuntos, as: 'movimientos' }],
        order: [['id', 'ASC']],
        transaction
    });
    if (canjes.length === 0) return [];

    const movimientos = canjes.flatMap((c) => c.movimientos);
    const clientes = await Cliente.findAll({
        where: { id: [...new Set(movimientos.map((m) => m.cliente_id))] },
        order: [['id', 'ASC']],
        lock: transaction.LOCK.UPDATE,
        paranoid: false,
        transaction
    });
    const porId = new Map(clientes.map((c) => [c.id, c]));
    // Con los clientes bloqueados: nadie más puede estar devolviendo estos canjes
    const devueltos = new Set(
        (
            await MovimientoPuntos.findAll({
                where: { revierte_a: movimientos.map((m) => m.id) },
                attributes: ['revierte_a'],
                transaction
            })
        ).map((m) => m.revierte_a)
    );

    const devoluciones = [];
    for (const canje of canjes) {
        const pendientes = canje.movimientos.filter((m) => !devueltos.has(m.id));
        if (pendientes.length === 0) continue;
        devoluciones.push(
            await aplicarOperacion(
                {
                    clave: crypto.randomUUID(),
                    huella: huellaDe({ tipo: TIPO.REVERSION, descuento_id: canje.descuento_id }),
                    tipo: TIPO.REVERSION,
                    descuentoId: canje.descuento_id,
                    empleadoId
                },
                pendientes.map((m) => ({ cliente: porId.get(m.cliente_id), puntos: -m.puntos, revierteA: m.id })),
                transaction
            )
        );
    }
    return devoluciones;
}

// ---------------------------------------------------------------------------------------------
// #167 (I-4): carga masiva y configuración de los puntos
// ---------------------------------------------------------------------------------------------

// Números por lote de la carga masiva: límite técnico del plan (§5), como el de POST /puntos/saldos
const MAX_LINEAS_CARGA = 50;

// La configuración de los puntos: nombre en la API → clave de la tabla configuracion (#164 las inserta)
const CLAVES_CONFIGURACION = Object.freeze({
    carga_masiva_cajero: 'puntos_carga_masiva_cajero',
    valor_bs: CLAVE_VALOR,
    max_por_numero: CLAVES_TOPES.porNumero,
    max_numeros: CLAVES_TOPES.numeros,
    // #249 (D12, ⚠ P-45): si se canjea en una orden con entrada por persona. Desde #382, también si se dan
    canje_modo_entrada: CLAVE_MODO_ENTRADA
});
// Los valores sí/no: en la API son true o false, en la base 1 o 0
const INTERRUPTORES = new Set(['carga_masiva_cajero', 'canje_modo_entrada']);

// Quien puede ajustar (el administrador, puntos.ajustar) usa la carga masiva siempre y no tiene el tope
// por número: es el que corrige. Los demás roles con puntos.carga_masiva (el cajero), solo con el
// interruptor encendido y con el tope. Todos suman y restan (P-25, #364). Se decide por permiso y no por
// rol (ADR-008).
const esAdministradorDePuntos = (rol) => tienePermiso(rol, 'puntos.ajustar');

// Desde #230 valor es texto en la base: configuracionService.leer lo devuelve como número, así la
// comparación `=== 1` sigue valiendo (con el texto '1' dejaría de cumplirse sin dar error)
async function leerConfiguracion(transaction) {
    const valores = await configuracionService.leer(Object.values(CLAVES_CONFIGURACION), { transaction });
    const valor = (clave) => valores[clave];
    return {
        carga_masiva_cajero: valor(CLAVES_CONFIGURACION.carga_masiva_cajero) === 1,
        // Texto con dos decimales ('20.00'), como los demás montos de la configuración
        valor_bs: configuracionService.centavosATexto(valor(CLAVES_CONFIGURACION.valor_bs)),
        max_por_numero: valor(CLAVES_CONFIGURACION.max_por_numero),
        max_numeros: valor(CLAVES_CONFIGURACION.max_numeros),
        canje_modo_entrada: valor(CLAVES_CONFIGURACION.canje_modo_entrada) === 1
    };
}

/**
 * GET /puntos/configuracion (administrador): el interruptor de la carga masiva, los topes, el valor de una
 * Dragomoneda (#382) y si se dan y se canjean en modo entrada (#249).
 */
async function obtenerConfiguracion() {
    return leerConfiguracion();
}

/**
 * PUT /puntos/configuracion (administrador). Cambia uno o varios valores; o cambian todos o ninguno.
 * - `carga_masiva_cajero`: true o false (D6: un sí/no).
 * - `canje_modo_entrada`: true o false (#249, D12 del plan de #244; ⚠ P-45).
 * - `valor_bs`: Bs que vale una Dragomoneda, más de 0 y con hasta dos decimales (#382; ⚠ P-43).
 * - `max_por_numero`: de 1 a 1 000 000 (el límite técnico de los ajustes).
 * - `max_numeros`: de 1 a 50, porque el diálogo del POS consulta los saldos de todos los números de una
 *   vez y POST /puntos/saldos acepta 50 como máximo.
 * Los valores son de prueba (⚠ P-24): el dueño decide los topes; esta ruta solo los guarda.
 */
async function actualizarConfiguracion(datos, empleadoId) {
    if (datos === null || typeof datos !== 'object' || Array.isArray(datos) || Object.keys(datos).length === 0) {
        throw errorConEstado(
            400,
            'Mande al menos uno de estos valores: carga_masiva_cajero, valor_bs, max_por_numero, max_numeros o canje_modo_entrada.'
        );
    }
    // Los mismos límites que el catálogo de la configuración (config/configuracion.js), que también los
    // revisa al guardar
    const limites = {
        max_por_numero: CATALOGO_CONFIGURACION[CLAVES_CONFIGURACION.max_por_numero].maximo,
        max_numeros: CATALOGO_CONFIGURACION[CLAVES_CONFIGURACION.max_numeros].maximo
    };
    const cambios = Object.entries(datos).map(([nombre, valor]) => {
        const clave = CLAVES_CONFIGURACION[nombre];
        if (!clave) throw errorConEstado(400, `"${nombre}" no es un valor de la configuración de Dragomonedas.`);
        if (INTERRUPTORES.has(nombre)) {
            if (typeof valor !== 'boolean') throw errorConEstado(400, `"${nombre}" tiene que ser true o false.`);
            return { clave, valor: valor ? 1 : 0 };
        }
        // Es dinero: lo valida y lo normaliza el catálogo de la configuración al guardar (escribir)
        if (nombre === 'valor_bs') return { clave, valor };
        const numero = leerEntero(valor);
        if (numero === null || numero < 1 || numero > limites[nombre]) {
            throw errorConEstado(400, `"${nombre}" tiene que ser un entero de 1 a ${limites[nombre]}.`);
        }
        return { clave, valor: numero };
    });

    // Con historial (#230): quién cambió el tope o el interruptor, y qué valor tenía antes
    return sequelize.transaction(async (t) => {
        await configuracionService.escribir(cambios, empleadoId, { transaction: t });
        return leerConfiguracion(t);
    });
}

/**
 * GET /puntos/carga-masiva: si quien pregunta puede usar la carga masiva ahora. El frontend muestra la
 * opción "Puntos" solo con `puede_usar`. Es solo para la pantalla: POST la vuelve a revisar.
 */
async function estadoCargaMasiva(rol) {
    const { carga_masiva_cajero: habilitada } = await leerConfiguracion();
    return { puede_usar: esAdministradorDePuntos(rol) || habilitada, habilitada_para_cajero: habilitada };
}

// Líneas de la carga masiva: [{ telefono, puntos }], con puntos distinto de 0 y con signo, ordenadas
// por número y sin números repetidos
function leerLineasCarga(lineas) {
    if (!Array.isArray(lineas) || lineas.length === 0 || lineas.length > MAX_LINEAS_CARGA) {
        throw errorConEstado(
            400,
            `"lineas" tiene que ser una lista de 1 a ${MAX_LINEAS_CARGA} números con sus Dragomonedas.`
        );
    }
    const vistas = new Set();
    const limpias = lineas.map((linea) => {
        const telefono = leerTelefono(linea?.telefono);
        if (vistas.has(telefono)) {
            throw errorConEstado(
                400,
                `El número ${escribirCelular(telefono)} está dos veces: júntalo en una sola línea.`
            );
        }
        vistas.add(telefono);
        const puntos = leerEntero(linea?.puntos);
        if (puntos === null || puntos === 0 || Math.abs(puntos) > MAX_PUNTOS_AJUSTE) {
            throw errorConEstado(
                400,
                `Las Dragomonedas del número ${escribirCelular(telefono)} tienen que ser un entero distinto de 0 (hasta ${MAX_PUNTOS_AJUSTE}, con signo).`
            );
        }
        return { telefono, puntos };
    });
    return limpias.sort((a, b) => a.telefono.localeCompare(b.telefono));
}

/**
 * POST /puntos/carga-masiva. Suma o resta puntos a varios números en un solo lote, con un motivo. TODO O
 * NADA: una sola transacción; si una línea falla (por ejemplo, dejaría un saldo negativo: 409
 * SALDO_INSUFICIENTE), no se aplica ninguna.
 * - El administrador la usa siempre. El cajero, solo con el interruptor encendido: si no, 403
 *   CARGA_MASIVA_DESHABILITADA. El interruptor se lee DENTRO de la transacción (no en un middleware):
 *   si el administrador lo apaga, el siguiente lote ya se rechaza.
 * - ⚠ Al cajero se le aplica el tope por número de la asignación (`puntos_max_por_numero`, P-24), al
 *   sumar y al restar: 400 TOPE_DE_PUNTOS. El dueño aceptó que reste (P-25), pero no dijo con qué tope: el
 *   mismo en los dos sentidos es un valor de prueba (#364). El administrador no lo tiene: con esto se
 *   cargarían, por ejemplo, los puntos que ya existan en papel (P-28).
 * - No pide el día abierto: no depende de un cobro, igual que un ajuste.
 * - Bloquea a los clientes ordenados por id (bloquearClientes): dos lotes con los mismos números en otro
 *   orden se esperan y no quedan en deadlock.
 */
async function cargaMasiva(datos = {}, empleado) {
    const clave = leerClave(datos.clave);
    const motivo = leerMotivo(datos.motivo);
    const lineas = leerLineasCarga(datos.lineas);
    const administrador = esAdministradorDePuntos(empleado.rol);
    const huella = huellaDe({ tipo: TIPO.CARGA_MASIVA, motivo, lineas });

    return conIdempotencia(clave, huella, empleado.id, async (t, revisar) => {
        if (!administrador) {
            const configuracion = await leerConfiguracion(t);
            if (!configuracion.carga_masiva_cajero) {
                throw errorConCodigo(
                    403,
                    'El administrador no habilitó la carga masiva de Dragomonedas para el cajero.',
                    'CARGA_MASIVA_DESHABILITADA'
                );
            }
            const pasada = lineas.find((l) => Math.abs(l.puntos) > configuracion.max_por_numero);
            if (pasada) {
                throw errorConCodigo(
                    400,
                    `Se pueden sumar o restar ${configuracion.max_por_numero} Dragomonedas por número como máximo (para el ${escribirCelular(pasada.telefono)} escribiste ${pasada.puntos}).`,
                    'TOPE_DE_PUNTOS',
                    { tope: configuracion.max_por_numero }
                );
            }
        }

        // Se crean también los números de las líneas que restan: si no tenían saldo, aplicarOperacion
        // responde 409 SALDO_INSUFICIENTE y la transacción se deshace entera, con los creados incluidos
        const clientes = await bloquearClientes(
            lineas.map((l) => l.telefono),
            t,
            { crear: true }
        );
        const repetida = await revisar(t);
        if (repetida) return repetida;

        return aplicarOperacion(
            { clave, huella, tipo: TIPO.CARGA_MASIVA, motivo, empleadoId: empleado.id },
            lineas.map((l) => ({ cliente: clientes.get(l.telefono), puntos: l.puntos })),
            t
        );
    });
}

module.exports = {
    TIPO,
    consultarSaldos,
    asignar,
    ajustar,
    revertirMovimiento,
    revertirDeCobro,
    obtenerConfiguracion,
    actualizarConfiguracion,
    estadoCargaMasiva,
    cargaMasiva,
    leerCanje,
    reglasDeOrden,
    descuentoDelCanje,
    bloquearClienteParaCanje,
    registrarCanje,
    canjeDeDescuento,
    descuentosConCanje,
    canjesDeDescuentos,
    devolverCanjes
};
