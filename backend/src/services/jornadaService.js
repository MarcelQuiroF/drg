'use strict';

// Apertura, cierre, reapertura y estado del día (#34, #35, RF-22, RF-56, RN-16), con el arqueo de la
// caja (#65, RF-23).
const { Op } = require('sequelize');
const { Jornada, JornadaReapertura, Empleado, Orden, Mesa, sequelize } = require('../models');
const { etiquetarMesas } = require('./etiquetaMesaService');
const { verificarCredenciales } = require('../utils/credenciales');
const { tienePermiso } = require('../config/permisos');
const { errorConEstado } = require('../utils/orderUtils');
const { fechaLocal } = require('../utils/fechas');
const { resumenDeCobros } = require('./cobrosService');
const { conflictosDeJornada } = require('./revisionSinConexionService');
const { pendientesDesde, registrarFaltas, resumenDe } = require('./asistenciaService');
const { sinEntregarDesde } = require('./comandaService');
const configuracionService = require('./configuracionService');
const { respaldarAlCerrar } = require('./respaldoService');
const { registrarAcceso } = require('../utils/registroDeAccesos');
const { aBs, aCentavos, montoDesdeCeroEnCentavos } = require('../utils/dinero');
const reloj = require('../utils/reloj');

const PERMISO = 'dia.abrir_cerrar';
// Solo el ADMIN lo tiene (RF-56, ⚠ valor de prueba, P-09)
const PERMISO_REABRIR = 'dia.reabrir';
// Largo de jornada_reapertura.motivo en la base (varchar(255))
const LARGO_MOTIVO = 255;
// Lo más que entra en jornada.monto_inicial (numeric(10,2)): 99 999 999.99 Bs
const MONTO_MAXIMO_CENTAVOS = 9_999_999_999;
const LARGO_NOTA_ARQUEO = 255;
const CIERRES_POR_PAGINA = 20;

// paranoid: false, el historial sigue nombrando a quien ya no trabaja en el local
const empleado = (as) => ({ model: Empleado, as, attributes: ['id', 'nombre'], paranoid: false });

// Quién abrió y quién cerró la jornada y, si se reabrió, cada reapertura en orden (#35)
const conDetalle = [
    empleado('abridor'),
    empleado('cerrador'),
    {
        model: JornadaReapertura,
        as: 'reaperturas',
        separate: true,
        order: [
            ['reabierta_en', 'ASC'],
            ['id', 'ASC']
        ],
        include: [empleado('reabridor'), empleado('cerradorAnterior')]
    }
];

// Como en la llegada (RF-43): quien tiene la sesión presta la pantalla y el que abre, cierra o
// reabre escribe su CI y su contraseña. Tiene que ser un empleado activo con el permiso.
// 403 y no 401: la sesión de quien presta la pantalla sigue siendo válida (#26).
async function identificar({ ci, contrasenia } = {}, accion, permiso = PERMISO, origen) {
    if (!ci || !contrasenia) {
        throw errorConEstado(400, `Para ${accion} el día hay que escribir el CI y la contraseña.`);
    }
    const empleado = await verificarCredenciales(ci, contrasenia, origen);
    if (!empleado) throw errorConEstado(403, 'CI o contraseña incorrectos, o el empleado está inactivo.');
    if (!tienePermiso(empleado.rol, permiso)) {
        registrarAcceso('firma', 'denegado', { ...origen, empleadoId: empleado.id, permiso, motivo: 'rol' });
        throw errorConEstado(403, `${empleado.nombre} no tiene permiso para ${accion} el día (${permiso}).`);
    }
    return empleado;
}

// El dinero de la caja que escribe quien abre o cierra (#65): obligatorio, y puede ser 0
function dineroEnCaja(monto, momento) {
    const centavos = montoDesdeCeroEnCentavos(monto);
    if (centavos === null || centavos > MONTO_MAXIMO_CENTAVOS) {
        throw errorConEstado(
            400,
            `Para ${momento} el día hay que escribir el dinero que hay en la caja: un monto de 0 o más, con hasta 2 decimales.`
        );
    }
    return centavos;
}

function notaDelArqueo(nota) {
    if (nota === undefined || nota === null) return null;
    if (typeof nota !== 'string') throw errorConEstado(400, 'La nota del arqueo tiene que ser un texto.');
    const texto = nota.trim();
    if (texto.length > LARGO_NOTA_ARQUEO) {
        throw errorConEstado(400, `La nota del arqueo no puede tener más de ${LARGO_NOTA_ARQUEO} caracteres.`);
    }
    return texto || null;
}

// Arqueo (#65, RF-23), en centavos enteros: debería haber = monto inicial + cobrado en efectivo. Se guarda
// el resultado y no solo lo contado: si más adelante la cuenta suma retiros (P-54), los cierres viejos no
// cambian. Sin monto inicial (días anteriores a #65) no hay con qué comparar: queda en null, no en 0.
function calcularArqueo({ montoInicial, efectivo, contado, nota }) {
    const esperado = montoInicial === null ? null : aCentavos(montoInicial) + aCentavos(efectivo);
    return {
        esperado: esperado === null ? null : aBs(esperado),
        contado: aBs(contado),
        diferencia: esperado === null ? null : aBs(contado - esperado),
        nota
    };
}

const fechaCorta = (fecha) => fecha.split('-').reverse().join('/');

// La jornada abierta o, si no hay, la última cerrada (con su resumen). Sin ninguna, null.
async function actual() {
    const jornada =
        (await Jornada.findOne({ where: { cerrada_en: null }, include: conDetalle })) ||
        (await Jornada.findOne({ order: [['abierta_en', 'DESC']], include: conDetalle }));
    return { abierta: Boolean(jornada && !jornada.cerrada_en), jornada };
}

// Solo si hay un día abierto (#200, permiso dia.ver): lo que necesitan la PWA del personal, la
// cocina y la cafetería para mostrar "Día cerrado". Sin montos ni quién abrió, a diferencia de
// actual(), que es la pantalla del día de la caja.
async function estado() {
    const abiertas = await Jornada.count({ where: { cerrada_en: null } });
    return { abierto: abiertas > 0 };
}

// Los días cerrados, del más nuevo al más viejo, con lo que quedó guardado en cada cierre (#347, RF-22 y
// RF-23): no recalcula nada. Un día reabierto que sigue abierto no sale hasta que se vuelva a cerrar.
async function cierres({ pagina = '1' } = {}) {
    const numero = /^[1-9]\d*$/.test(String(pagina)) ? Number(pagina) : NaN;
    if (!Number.isSafeInteger(numero)) throw errorConEstado(400, 'La página tiene que ser un entero de 1 o más.');
    const { count, rows } = await Jornada.findAndCountAll({
        where: { cerrada_en: { [Op.ne]: null } },
        include: conDetalle,
        distinct: true,
        order: [['fecha', 'DESC']],
        limit: CIERRES_POR_PAGINA,
        offset: (numero - 1) * CIERRES_POR_PAGINA
    });
    return { pagina: numero, por_pagina: CIERRES_POR_PAGINA, total: count, cierres: rows };
}

// `monto_inicial`: el dinero que hay en la caja al abrir (#65)
async function abrir({ monto_inicial: monto, ...credenciales } = {}, origen) {
    const montoInicial = dineroEnCaja(monto, 'abrir');
    const empleado = await identificar(credenciales, 'abrir', PERMISO, origen);
    const ahora = reloj.ahora();
    const fecha = fechaLocal(ahora); // día de Bolivia (#27)

    const jornada = await sequelize.transaction(async (t) => {
        // Mensajes claros para los casos comunes. Si dos aperturas llegan a la vez, las dos pasan
        // por aquí y la base rechaza la segunda por jornada_una_abierta (409 en errorHandler).
        const abierta = await Jornada.findOne({ where: { cerrada_en: null }, transaction: t });
        if (abierta) throw errorConEstado(409, `El día ${fechaCorta(abierta.fecha)} sigue abierto: ciérralo primero.`);

        const deHoy = await Jornada.findOne({ where: { fecha }, transaction: t });
        if (deHoy) {
            throw errorConEstado(
                409,
                `El día ${fechaCorta(fecha)} ya se cerró. Para corregirlo, el administrador lo reabre.`
            );
        }

        return Jornada.create(
            { fecha, abierta_por: empleado.id, abierta_en: ahora, monto_inicial: aBs(montoInicial) },
            { transaction: t }
        );
    });
    return Jornada.findByPk(jornada.id, { include: conDetalle });
}

// `monto_contado`: el dinero que se contó en la caja (#65). Tres avisos se aceptan repitiendo la petición:
// `cerrar_sin_confirmar: true`, las llegadas sin confirmar (RF-43); `cerrar_sin_entregar: true`, la comida sin
// entregar (RF-64), y `aceptar_diferencia: true`, que lo contado no coincida con lo que debería haber (RF-23).
// Cada uno acepta solo el suyo: quien cierra manda todos los que ya aceptó.
async function cerrar(
    {
        cerrar_sin_confirmar: aceptaAviso,
        cerrar_sin_entregar: aceptaSinEntregar,
        monto_contado: monto,
        aceptar_diferencia: aceptaDiferencia,
        nota_arqueo: notaArqueo,
        ...credenciales
    } = {},
    origen
) {
    const contado = dineroEnCaja(monto, 'cerrar');
    const nota = notaDelArqueo(notaArqueo);
    const empleado = await identificar(credenciales, 'cerrar', PERMISO, origen);

    const { id, faltas } = await sequelize.transaction(async (t) => {
        // FOR UPDATE: espera a las operaciones que tienen el día "en uso" (FOR SHARE, utils/jornada.js)
        // y deja esperando a las que llegan. Dos cierres a la vez: el segundo, al obtener el bloqueo,
        // ya no encuentra la fila abierta.
        const abierta = await Jornada.findOne({ where: { cerrada_en: null }, transaction: t, lock: t.LOCK.UPDATE });
        if (!abierta) throw errorConEstado(409, 'No hay un día abierto para cerrar.');

        // ADR-016, decisión 15 (#298): no se cierra con conflictos del modo sin internet sin resolver. El
        // resumen del cierre no tendría el dinero que sí está en la caja. Es seguro contra una subida en
        // curso: los conflictos se guardan con la jornada bloqueada FOR SHARE (loteSinConexionService), así
        // que este FOR UPDATE espera a que queden guardados y esta consulta los ve.
        const conflictos = await conflictosDeJornada(abierta.id, t);
        if (conflictos.length > 0) {
            const ordenes = [...new Map(conflictos.map((c) => [c.orden_ref, c])).values()];
            const error = errorConEstado(
                409,
                `No se puede cerrar el día: hay ${conflictos.length} operación(es) del modo sin internet en conflicto ` +
                    `(${ordenes.length} orden(es)). El administrador las resuelve en Administración → Órdenes sin internet.`
            );
            error.datos = {
                codigo: 'CONFLICTOS_SIN_RESOLVER',
                conflictos: conflictos.length,
                ordenesEnConflicto: ordenes.map((c) => ({ orden: c.orden_ref, orden_id: c.orden_id }))
            };
            throw error;
        }

        // Decisión de Marcelo (sesión 6.1, ⚠ confirmar con el dueño el 10/12): con órdenes abiertas
        // no se cierra. Hay que cobrarlas o borrarlas antes; así cada día cierra sin pendientes.
        const pendientes = await Orden.findAll({
            where: { finalizado: false },
            include: [{ model: Mesa, attributes: ['id', 'nombre', 'numero'], paranoid: false }],
            order: [['id', 'ASC']],
            transaction: t
        });
        if (pendientes.length > 0) {
            await etiquetarMesas(
                pendientes.map((o) => o.Mesa),
                { transaction: t }
            );
            const error = errorConEstado(
                409,
                `No se puede cerrar el día: hay ${pendientes.length} orden(es) abierta(s). Cóbralas o bórralas antes.`
            );
            error.datos = {
                codigo: 'ORDENES_ABIERTAS',
                ordenesAbiertas: pendientes.map((o) => ({
                    id: o.id,
                    total: Number(o.total),
                    mesa: o.Mesa
                        ? {
                              id: o.Mesa.id,
                              nombre: o.Mesa.nombre,
                              numero: o.Mesa.numero,
                              etiqueta: o.Mesa.get('etiqueta')
                          }
                        : null
                }))
            };
            throw error;
        }

        // RF-43 (#331): avisa, no impide. Va después de lo de arriba, que hay que resolver igual. Se aceptan
        // quedando "sin confirmar", y el administrador las ve en su panel.
        const sinConfirmar = await pendientesDesde(abierta.fecha, { transaction: t });
        if (sinConfirmar.length > 0 && aceptaAviso !== true) {
            const error = errorConEstado(409, `Hay ${sinConfirmar.length} llegada(s) sin confirmar.`);
            error.datos = {
                codigo: 'ASISTENCIAS_SIN_CONFIRMAR',
                asistenciasSinConfirmar: sinConfirmar.map(resumenDe)
            };
            throw error;
        }

        // RF-64 (#346): avisa, no impide. El administrador lo puede apagar (⚠ P-60): "Entregado" se marca solo en
        // la aplicación del personal. Va antes que el arqueo, que es el último: contar el dinero es lo que más
        // cuesta repetir.
        if (aceptaSinEntregar !== true) {
            const { avisar_comida_sin_entregar: avisar } = await configuracionService.leer(
                ['avisar_comida_sin_entregar'],
                { transaction: t }
            );
            const sinEntregar = avisar === 'SI' ? await sinEntregarDesde(abierta.abierta_en, { transaction: t }) : [];
            if (sinEntregar.length > 0) {
                const unidades = sinEntregar.reduce((suma, { cantidad }) => suma + cantidad, 0);
                const error = errorConEstado(409, `Quedó comida sin entregar: ${unidades} unidad(es).`);
                error.datos = { codigo: 'COMIDA_SIN_ENTREGAR', comidaSinEntregar: sinEntregar };
                throw error;
            }
        }

        const cierre = reloj.ahora();
        // Lo cobrado entre la apertura y el cierre: una venta pasada la medianoche cuenta en su jornada.
        // Un día reabierto (#35) se vuelve a calcular entero: abierta_en es el de la primera apertura y,
        // como solo se reabre el último día, entre su primer cierre y la reapertura no hubo cobros.
        const resumen = await resumenDeCobros(abierta.abierta_en, cierre, { transaction: t });

        // RF-23 (#65): también avisa y no impide (⚠ P-58). Si faltaran 5 Bs y eso bloqueara el cierre, al día
        // siguiente no se podría abrir. La cuenta se hace aquí, con la jornada bloqueada FOR UPDATE: un cobro
        // o una anulación tienen el día FOR SHARE, así que ninguno cambia el efectivo entre esta cuenta y el
        // cierre. El aviso no dice montos ni si falta o sobra: quien cierra cuenta a ciegas (⚠ P-57).
        const caja = calcularArqueo({
            montoInicial: abierta.monto_inicial,
            efectivo: resumen.efectivo,
            contado,
            nota
        });
        if (caja.diferencia && aceptaDiferencia !== true) {
            const error = errorConEstado(
                409,
                'El dinero contado no coincide con lo que debería haber en la caja. Cuéntalo otra vez.'
            );
            error.datos = { codigo: 'ARQUEO_NO_CUADRA' };
            throw error;
        }

        const faltas = await registrarFaltas(abierta.fecha, cierre, t);
        await abierta.update(
            { cerrada_por: empleado.id, cerrada_en: cierre, resumen: { ...resumen, caja } },
            { transaction: t }
        );
        return { id: abierta.id, faltas };
    });
    respaldarAlCerrar(); // con la transacción ya confirmada, para que el respaldo tenga el cierre (ADR-004)
    return { jornada: await Jornada.findByPk(id, { include: conDetalle }), faltas };
}

// Reabrir un día cerrado (#35, RF-56): la misma fila vuelve a abierta y el cierre que se deshace
// queda en jornada_reapertura, con quién reabrió, cuándo y por qué. Así el candado del día, el
// índice jornada_una_abierta y el cierre de #34 siguen igual.
async function reabrir(id, { ci, contrasenia, motivo } = {}, origen) {
    const jornadaId = Number(id);
    if (!Number.isSafeInteger(jornadaId) || jornadaId <= 0) throw errorConEstado(400, 'El id del día no es válido.');
    const texto = String(motivo ?? '').trim();
    if (!texto) throw errorConEstado(400, 'Para reabrir el día hay que escribir el motivo (RF-56).');
    if (texto.length > LARGO_MOTIVO) {
        throw errorConEstado(400, `El motivo no puede tener más de ${LARGO_MOTIVO} caracteres.`);
    }
    // Fuera de la transacción: bcrypt tarda y no conviene tener la fila bloqueada mientras tanto
    const empleado = await identificar({ ci, contrasenia }, 'reabrir', PERMISO_REABRIR, origen);

    await sequelize.transaction(async (t) => {
        // FOR UPDATE: dos reaperturas del mismo día a la vez se esperan, y la segunda encuentra el día
        // ya abierto (409). Sin el bloqueo, las dos leerían "cerrado" y las dos lo reabrirían: el
        // índice jornada_una_abierta no lo impide porque es la misma fila. También espera a un
        // cierre en curso de este día. Solo bloquea la jornada (orden jornada → orden → mesa).
        const jornada = await Jornada.findByPk(jornadaId, { transaction: t, lock: t.LOCK.UPDATE });
        if (!jornada) throw errorConEstado(404, 'No existe ese día.');
        if (!jornada.cerrada_en) throw errorConEstado(409, `El día ${fechaCorta(jornada.fecha)} ya está abierto.`);

        // Mensaje claro para el caso común. La regla "un solo día abierto" la garantiza la base: si
        // otro día se abre a la vez, el UPDATE de abajo choca con jornada_una_abierta (409).
        const abierta = await Jornada.findOne({ where: { cerrada_en: null }, transaction: t });
        if (abierta) throw errorConEstado(409, `El día ${fechaCorta(abierta.fecha)} sigue abierto: ciérralo primero.`);

        const cierreAnterior = { por: jornada.cerrada_por, en: jornada.cerrada_en, resumen: jornada.resumen };
        await jornada.update({ cerrada_por: null, cerrada_en: null, resumen: null }, { transaction: t });

        // Solo el último día (decisión de Marcelo, ⚠ valor de prueba hasta P-09). Se comprueba
        // DESPUÉS del UPDATE: con este día ya abierto en jornada_una_abierta, nadie más puede abrir
        // uno hasta que esta transacción termine, así que lo que se ve aquí ya no cambia. Antes del
        // UPDATE, otro día se podría abrir y cerrar entre la consulta y la reapertura.
        const posterior = await Jornada.findOne({
            where: { fecha: { [Op.gt]: jornada.fecha } },
            order: [['fecha', 'DESC']],
            transaction: t
        });
        if (posterior) {
            throw errorConEstado(409, `Solo se puede reabrir el último día (${fechaCorta(posterior.fecha)}).`);
        }

        await JornadaReapertura.create(
            {
                jornada_id: jornada.id,
                reabierta_por: empleado.id,
                reabierta_en: reloj.ahora(),
                motivo: texto,
                cierre_anterior_por: cierreAnterior.por,
                cierre_anterior_en: cierreAnterior.en,
                resumen_anterior: cierreAnterior.resumen
            },
            { transaction: t }
        );
    });
    return Jornada.findByPk(jornadaId, { include: conDetalle });
}

module.exports = { actual, cierres, estado, abrir, cerrar, reabrir };
