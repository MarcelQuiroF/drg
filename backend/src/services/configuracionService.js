'use strict';

// Configuración del local (#230, D2 y D4 del plan de #228, ADR-014).
//
// - leer(claves): la ÚNICA forma de leer valores. Lee varias claves en una sola consulta y las devuelve
//   convertidas a su tipo. Si una clave falta en la base, falla a la vista: antes cada servicio usaba
//   su propio valor de respaldo, y la tolerancia de reserva quedaba en 20 min sin que nadie lo notara
//   (RN-02 dice 30).
// - escribir(cambios): la ÚNICA forma de cambiar valores. Bloquea las filas, guarda y anota cada cambio
//   en configuracion_cambio en la misma transacción, solo si el valor cambió.
//
// El catálogo de claves, con sus tipos y límites, está en config/configuracion.js.

const { Configuracion, ConfiguracionCambio, Empleado, sequelize } = require('../models');
const { CATALOGO, TIPOS, GRUPOS, existeClave, clavesDelGrupo } = require('../config/configuracion');
const { errorConEstado } = require('../utils/orderUtils');

const MAX_CAMBIOS_LISTADOS = 200;
const CAMBIOS_POR_DEFECTO = 50;

// ---------------------------------------------------------------------------------------------
// Conversión entre el texto de la base y el valor que usa el código
// ---------------------------------------------------------------------------------------------

// '1234.50' → 123450. Se parte el texto en lugar de multiplicar un decimal, para no arrastrar
// centavos fantasma de la coma flotante.
function textoACentavos(texto) {
    const [enteros, decimales] = texto.split('.');
    return Number(enteros) * 100 + Number(decimales);
}

const centavosATexto = (centavos) => `${Math.floor(centavos / 100)}.${String(centavos % 100).padStart(2, '0')}`;

// Del texto guardado al valor que usa el código: ENTERO → número, DINERO → centavos (entero),
// OPCION → texto. Con centavos enteros las cuentas de dinero no tienen errores de redondeo.
function convertir(tipo, texto) {
    if (tipo === TIPOS.ENTERO) return Number(texto);
    if (tipo === TIPOS.DINERO) return textoACentavos(texto);
    return texto;
}

// Lo que se muestra en la API: los enteros como número (así el modal de reservas no cambia), el
// dinero como '10.00' (como los demás montos de la API) y las opciones como texto.
function valorParaMostrar(tipo, texto) {
    if (tipo === TIPOS.ENTERO) return Number(texto);
    return texto;
}

// Del valor que manda la pantalla al texto que se guarda, con los límites del catálogo. Lanza 400 con
// un mensaje que nombra la clave. Los <input> mandan números como texto ("30"): se aceptan.
function normalizar(clave, valor) {
    const definicion = CATALOGO[clave];
    const nombre = `"${clave}"`;

    if (definicion.tipo === TIPOS.OPCION) {
        const opciones = definicion.opciones.map((o) => o.valor);
        if (typeof valor !== 'string' || !opciones.includes(valor)) {
            throw errorConEstado(400, `${nombre} tiene que ser uno de estos valores: ${opciones.join(', ')}.`);
        }
        return valor;
    }

    const texto = typeof valor === 'number' ? String(valor) : typeof valor === 'string' ? valor.trim() : '';

    if (definicion.tipo === TIPOS.ENTERO) {
        const numero = /^-?[0-9]+$/.test(texto) ? Number(texto) : NaN;
        if (!Number.isSafeInteger(numero) || numero < definicion.minimo || numero > definicion.maximo) {
            throw errorConEstado(
                400,
                `${nombre} tiene que ser un número entero de ${definicion.minimo} a ${definicion.maximo}.`
            );
        }
        return String(numero);
    }

    // DINERO: hasta dos decimales. 12 → '12.00', '7.5' → '7.50'. Un número como 0.30000000000000004
    // no pasa: no se redondea en silencio.
    const forma = /^([0-9]{1,7})(?:\.([0-9]{1,2}))?$/.exec(texto);
    const centavos = forma ? Number(forma[1]) * 100 + Number((forma[2] || '0').padEnd(2, '0')) : NaN;
    if (!Number.isSafeInteger(centavos) || centavos < definicion.minimo * 100 || centavos > definicion.maximo * 100) {
        throw errorConEstado(
            400,
            `${nombre} tiene que ser un monto de Bs ${definicion.minimo} a Bs ${definicion.maximo}, con hasta dos decimales.`
        );
    }
    return centavosATexto(centavos);
}

// Una clave que el código pide y no está en la base es un error del despliegue (falta correr las
// migraciones), no de quien usa la pantalla: responde 500 con un mensaje que dice qué hacer.
function faltaLaClave(clave) {
    // Con `status` explícito el registro de errores conserva el mensaje (#70)
    return errorConEstado(
        500,
        `Falta la clave de configuración "${clave}" en la base. Corra las migraciones (npm run db:preparar).`
    );
}

// ---------------------------------------------------------------------------------------------
// Lectura
// ---------------------------------------------------------------------------------------------

/**
 * Lee varias claves en UNA consulta y devuelve { clave: valor } con cada valor ya convertido:
 * ENTERO → número, DINERO → centavos (entero), OPCION → texto. Leer juntas las claves que se usan
 * juntas (el modo y el precio de la entrada) asegura que salgan del mismo momento.
 * @param {string[]} claves  claves del catálogo (config/configuracion.js)
 * @param {{ transaction?: object }} [opciones]  la transacción de la operación, si la hay
 */
async function leer(claves, { transaction } = {}) {
    for (const clave of claves) {
        if (!existeClave(clave)) throw new Error(`"${clave}" no está en el catálogo de configuración.`);
    }
    const filas = await Configuracion.findAll({ where: { clave: claves }, transaction });
    const porClave = new Map(filas.map((f) => [f.clave, f]));
    const resultado = {};
    for (const clave of claves) {
        const fila = porClave.get(clave);
        if (!fila) throw faltaLaClave(clave);
        resultado[clave] = convertir(fila.tipo, fila.valor);
    }
    return resultado;
}

/**
 * GET /configuracion: todas las claves de la base con su tipo, su valor y lo que dice el catálogo
 * (grupo, etiqueta, ayuda, unidad, límites, opciones y permiso), para que la pantalla no repita esos datos.
 */
async function listar() {
    const filas = await Configuracion.findAll({ order: [['clave', 'ASC']] });
    return filas.map((fila) => {
        const definicion = CATALOGO[fila.clave] || {};
        return {
            id: fila.id,
            clave: fila.clave,
            tipo: fila.tipo,
            valor: valorParaMostrar(fila.tipo, fila.valor),
            descripcion: fila.descripcion,
            grupo: definicion.grupo ?? null,
            etiqueta: definicion.etiqueta ?? null,
            ayuda: definicion.ayuda ?? null,
            regla: definicion.regla ?? null,
            unidad: definicion.unidad ?? null,
            minimo: definicion.minimo ?? null,
            maximo: definicion.maximo ?? null,
            opciones: definicion.opciones ?? null,
            permiso: definicion.permiso ?? null,
            createdAt: fila.createdAt,
            updatedAt: fila.updatedAt
        };
    });
}

// ---------------------------------------------------------------------------------------------
// Escritura con historial
// ---------------------------------------------------------------------------------------------

/**
 * Cambia una o varias claves y anota cada cambio en configuracion_cambio, todo en una transacción: o
 * cambian todas o ninguna. Quien llama ya validó que la clave es de su grupo; aquí se vuelve a
 * normalizar el valor con el catálogo, así ninguna ruta puede guardar algo fuera de los límites.
 *
 * Concurrencia: bloquea las filas que cambia (FOR UPDATE, por clave en orden alfabético) ANTES de leer
 * el valor anterior. Si dos administradores cambian la misma clave a la vez, el segundo espera al
 * primero y anota como "antes" el valor que dejó el primero, no el que leyó al empezar. No toca la
 * jornada ni las órdenes, así que no se cruza con la cadena jornada → orden → mesa: no hay deadlock.
 *
 * @param {{ clave: string, valor: any }[]} cambios
 * @param {number} empleadoId  quien hace el cambio (de la sesión)
 * @returns {Promise<{ clave: string, valor_anterior: string, valor_nuevo: string }[]>} lo que cambió
 */
async function escribir(cambios, empleadoId, { transaction } = {}) {
    const nuevos = cambios.map(({ clave, valor }) => {
        if (!existeClave(clave)) throw errorConEstado(400, `La clave de configuración "${clave ?? ''}" no existe.`);
        return { clave, texto: normalizar(clave, valor) };
    });
    const claves = nuevos.map((c) => c.clave);
    if (new Set(claves).size !== claves.length) {
        throw errorConEstado(400, 'Cada clave de configuración puede aparecer una sola vez.');
    }

    const hacer = async (t) => {
        const filas = await Configuracion.findAll({
            where: { clave: claves },
            order: [['clave', 'ASC']],
            lock: t.LOCK.UPDATE,
            transaction: t
        });
        const porClave = new Map(filas.map((f) => [f.clave, f]));
        const hechos = [];
        for (const { clave, texto } of nuevos) {
            const fila = porClave.get(clave);
            if (!fila) throw faltaLaClave(clave);
            if (fila.valor === texto) continue;
            hechos.push({ clave, valor_anterior: fila.valor, valor_nuevo: texto });
            await fila.update({ valor: texto }, { transaction: t });
        }
        if (hechos.length > 0) {
            await ConfiguracionCambio.bulkCreate(
                hechos.map((h) => ({ ...h, empleado_id: empleadoId })),
                { transaction: t }
            );
        }
        return hechos;
    };

    return transaction ? hacer(transaction) : sequelize.transaction(hacer);
}

// Las claves de las Dragomonedas (#164: los topes de la asignación y el interruptor de la carga
// masiva) no se cambian por PUT /configuracion, ni siquiera el ADMIN: esa ruta la usan el cajero y el
// mesero (configuracion.editar), y así podrían subirse el tope o habilitarse la carga masiva. Las
// cambia solo el administrador con su propia ruta (PUT /puntos/configuracion, puntos.ajustar, #167).
// Lo mismo con las del cobro (#230, PUT /configuracion/cobro) y las del cierre del día (#346, PUT
// /configuracion/cierre).
function errorDeOtroGrupo(clave) {
    const { grupo } = CATALOGO[clave];
    if (grupo === GRUPOS.DRAGOMONEDAS) {
        return errorConEstado(
            400,
            `"${clave}" es de las Dragomonedas: solo la cambia el administrador desde su configuración.`
        );
    }
    if (grupo === GRUPOS.CIERRE) {
        return errorConEstado(
            400,
            `"${clave}" es del cierre del día: solo la cambia el administrador (PUT /configuracion/cierre).`
        );
    }
    return errorConEstado(
        400,
        `"${clave}" es del cobro de los juegos: solo la cambia el administrador (PUT /configuracion/cobro).`
    );
}

/**
 * PUT /configuracion (configuracion.editar: cajero, mesero y admin, RN-16). Solo las claves de
 * reservas: { configuraciones: [{ clave, valor }] }. Se valida todo antes de guardar (#25).
 */
async function actualizarReservas(configuraciones, empleadoId) {
    if (!Array.isArray(configuraciones) || configuraciones.length === 0) {
        throw errorConEstado(400, '"configuraciones" tiene que ser una lista con al menos un valor.');
    }
    const cambios = configuraciones.map((item) => {
        const clave = item?.clave;
        if (!existeClave(clave)) throw errorConEstado(400, `La clave de configuración "${clave ?? ''}" no existe.`);
        if (CATALOGO[clave].grupo !== GRUPOS.RESERVAS) throw errorDeOtroGrupo(clave);
        return { clave, valor: item.valor };
    });
    return escribir(cambios, empleadoId);
}

// { clave: valor } → [{ clave, valor }], solo con claves de ese grupo. `nombre`: cómo se llama en el error.
function cambiosDelGrupo(grupo, nombre, datos) {
    const permitidas = clavesDelGrupo(grupo);
    if (datos === null || typeof datos !== 'object' || Array.isArray(datos) || Object.keys(datos).length === 0) {
        throw errorConEstado(400, `Mande al menos uno de estos valores: ${permitidas.join(', ')}.`);
    }
    return Object.entries(datos).map(([clave, valor]) => {
        if (!permitidas.includes(clave)) throw errorConEstado(400, `"${clave}" no es un valor ${nombre}.`);
        return { clave, valor };
    });
}

/**
 * PUT /configuracion/cobro (configuracion.cobro: solo ADMIN, D3). Cuerpo:
 * { "modo_cobro_juegos": "ENTRADA", "precio_entrada": 12 }, uno o los dos. Las órdenes abiertas no
 * cambian: cada orden copia el modo y el precio al abrirse (#231).
 * @returns {Promise<{ modo_cobro_juegos: string, precio_entrada: string }>} los valores que quedaron
 */
async function actualizarCobro(datos, empleadoId) {
    const cambios = cambiosDelGrupo(GRUPOS.COBRO, 'del cobro de los juegos', datos);
    return sequelize.transaction(async (t) => {
        await escribir(cambios, empleadoId, { transaction: t });
        return valoresDelCobro(t);
    });
}

async function valoresDelCobro(transaction) {
    const { modo_cobro_juegos: modo, precio_entrada: centavos } = await leer(clavesDelGrupo(GRUPOS.COBRO), {
        transaction
    });
    return { modo_cobro_juegos: modo, precio_entrada: centavosATexto(centavos) };
}

/**
 * PUT /configuracion/cierre (configuracion.cierre: solo ADMIN, #346). Cuerpo:
 * { "avisar_comida_sin_entregar": "NO" }.
 * @returns {Promise<{ avisar_comida_sin_entregar: string }>} el valor que quedó
 */
async function actualizarCierre(datos, empleadoId) {
    const cambios = cambiosDelGrupo(GRUPOS.CIERRE, 'del cierre del día', datos);
    return sequelize.transaction(async (t) => {
        await escribir(cambios, empleadoId, { transaction: t });
        return leer(clavesDelGrupo(GRUPOS.CIERRE), { transaction: t });
    });
}

/**
 * GET /configuracion/cambios (configuracion.cobro). El historial, el más reciente primero, con el
 * nombre de quien cambió (también si después lo dieron de baja). `?limite=` de 1 a 200 (50 si no
 * viene): la pantalla muestra los 50 más recientes.
 */
async function listarCambios({ limite } = {}) {
    let cantidad = CAMBIOS_POR_DEFECTO;
    if (limite !== undefined) {
        cantidad = /^[0-9]+$/.test(String(limite)) ? Number(limite) : NaN;
        if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > MAX_CAMBIOS_LISTADOS) {
            throw errorConEstado(400, `"limite" tiene que ser un entero de 1 a ${MAX_CAMBIOS_LISTADOS}.`);
        }
    }
    const filas = await ConfiguracionCambio.findAll({
        include: [{ model: Empleado, as: 'empleado', attributes: ['id', 'nombre'], paranoid: false }],
        order: [['id', 'DESC']],
        limit: cantidad
    });
    return filas.map((f) => ({
        id: f.id,
        clave: f.clave,
        etiqueta: CATALOGO[f.clave]?.etiqueta ?? null,
        valor_anterior: f.valor_anterior,
        valor_nuevo: f.valor_nuevo,
        fecha: f.fecha,
        empleado: f.empleado ? { id: f.empleado.id, nombre: f.empleado.nombre } : null
    }));
}

module.exports = {
    leer,
    listar,
    escribir,
    actualizarReservas,
    actualizarCobro,
    actualizarCierre,
    valoresDelCobro,
    listarCambios,
    normalizar,
    centavosATexto
};
