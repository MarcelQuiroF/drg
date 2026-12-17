'use strict';

// Entrada por persona en la orden (#231, RF-70, RN-24, ADR-014).
//
// - La orden guarda al abrirse cómo cobra los juegos (orden.modo_juegos) y el precio de la entrada
//   (orden.precio_entrada): ver ordenService.crearOrden. Cambiar la configuración después no la toca.
// - En modo ENTRADA los juegos no se prestan sueltos: se cobra UNA línea de contenedor_juego con
//   tipo = 'ENTRADA', sin juego, cantidad = personas y precio_unitario = orden.precio_entrada (D1).
//   Como es una línea de juegos, el total, los descuentos, la cuenta por ítems, el cierre del día y
//   el panel la suman sin cambiar sus cálculos.
// - Las personas se cargan con el TOTAL ("son 4"), no con "+1" (D6): si el POS reintenta por mala
//   señal, repetir el pedido deja 4 personas y no cobra dos veces.
//
// Bloqueos, como en todo el backend: jornada (FOR SHARE, el día tiene que estar abierto, #34) → orden
// (FOR UPDATE, #124), y todo lo demás con la misma transacción. Dos pedidos a la vez sobre la misma
// orden quedan en fila: el segundo ve la línea que dejó el primero y no crea otra.
const { ContenedorJuego, sequelize } = require('../models');
const {
    bloquearOrden,
    actualizarTotalOrden,
    comprobarUnidadesPagadas,
    comprobarDescuentosDeLinea,
    comprobarQueNoSubeConDescuento,
    comprobarQueSePuedeQuitar,
    errorConEstado
} = require('../utils/orderUtils');
const { bloquearDiaAbierto } = require('../utils/jornada');
const { horaLocalDe } = require('../utils/fechas');

const MODOS = Object.freeze({ TAMANO: 'TAMANO', ENTRADA: 'ENTRADA' });
const TIPOS_DE_LINEA = Object.freeze({ PRESTAMO: 'PRESTAMO', ENTRADA: 'ENTRADA' });

// Límite técnico para atajar un error de tipeo (no es una regla del negocio)
const MAXIMO_PERSONAS = 999;

function errorConCodigo(status, mensaje, codigo) {
    const error = errorConEstado(status, mensaje);
    error.datos = { codigo };
    return error;
}

function validarPersonas(personas) {
    if (!Number.isInteger(personas) || personas < 0 || personas > MAXIMO_PERSONAS) {
        throw errorConEstado(
            400,
            `Indique cuántas personas pagan entrada: un número entero de 0 a ${MAXIMO_PERSONAS} (personas).`
        );
    }
}

// PUT /ordenes/:id/entrada { personas }. Deja la orden con exactamente `personas` entradas:
// crea la línea, cambia su cantidad o, con 0, la quita (reglas de #44). Bajar por debajo de las
// entradas ya pagadas en la cuenta por ítems responde 409 ITEM_PAGADO (#36), y por debajo de su
// descuento propio, 409 ITEM_CON_DESCUENTO (#248). Subir con un descuento propio, también 409
// ITEM_CON_DESCUENTO (#263): las personas nuevas heredarían un descuento que no era para ellas.
// Devuelve { entrada: la línea o null, total: el total de la orden }.
async function cargarPersonas(ordenId, personas) {
    validarPersonas(personas);

    return await sequelize.transaction(async (t) => {
        await bloquearDiaAbierto(t);
        const orden = await bloquearOrden(ordenId, t);
        return cargarPersonasEnOrden(orden, personas, t);
    });
}

// Lo mismo, con el día y la orden ya bloqueados por quien llama. La subida de la cola sin internet
// (#288) pasa `hora`: la hora en que se cargaron las personas (ADR-016, decisión 4).
async function cargarPersonasEnOrden(orden, personas, t, { hora } = {}) {
    validarPersonas(personas);
    if (orden.modo_juegos !== MODOS.ENTRADA) {
        throw errorConCodigo(
            409,
            'La orden cobra los juegos por tamaño: no lleva entrada por persona.',
            'ORDEN_POR_TAMANO'
        );
    }

    let linea = await ContenedorJuego.findOne({
        where: { orden_id: orden.id, tipo: TIPOS_DE_LINEA.ENTRADA },
        transaction: t
    });

    if (personas === 0) {
        if (linea) {
            await comprobarQueSePuedeQuitar(linea, t); // #36, #44
            await linea.destroy({ transaction: t });
            linea = null;
        }
    } else if (!linea) {
        // El precio es el que la orden guardó al abrirse (D5), no el de la configuración de hoy
        linea = await ContenedorJuego.create(
            {
                orden_id: orden.id,
                tipo: TIPOS_DE_LINEA.ENTRADA,
                juego_id: null,
                precio_unitario: orden.precio_entrada,
                cantidad: personas,
                // Hora de la primera carga, en la zona de la conexión (Bolivia), como los préstamos (#27)
                hora_inicio: hora ? horaLocalDe(hora) : sequelize.literal('LOCALTIME(0)'),
                ...(hora ? { createdAt: hora } : {})
            },
            { transaction: t }
        );
    } else if (linea.cantidad !== personas) {
        await comprobarQueNoSubeConDescuento(linea, personas, t); // #263
        await comprobarUnidadesPagadas(linea, personas, t); // #36
        await comprobarDescuentosDeLinea(linea, personas, t); // #248 (D3)
        await linea.update({ cantidad: personas }, { transaction: t });
    }

    const total = await actualizarTotalOrden(orden.id, t);
    const entrada = linea ? await ContenedorJuego.findByPk(linea.id, { transaction: t }) : null;
    return { entrada, total: Math.round(total * 100) / 100 };
}

// PUT /ordenes/:id/modo-juegos { modo } (D7). Una orden cambia solo entre el modo con que empezó y
// TAMANO, y solo si no tiene juegos ni entradas cargadas: así no se pierde nada cobrado ni quedan
// préstamos y entradas mezclados. Volver a ENTRADA solo si la orden empezó en entrada (tiene
// precio_entrada): una orden que empezó por tamaño no tiene precio de entrada que usar.
// Pedir el modo que ya tiene no cambia nada (idempotente).
async function cambiarModo(ordenId, modo) {
    if (!Object.values(MODOS).includes(modo)) {
        throw errorConEstado(400, 'El modo tiene que ser TAMANO o ENTRADA (modo).');
    }

    return await sequelize.transaction(async (t) => {
        await bloquearDiaAbierto(t);
        const orden = await bloquearOrden(ordenId, t);
        if (orden.modo_juegos === modo) return orden;

        if (modo === MODOS.ENTRADA && orden.precio_entrada === null) {
            throw errorConCodigo(
                409,
                'La orden empezó cobrando los juegos por tamaño: no puede pasar a entrada por persona.',
                'ORDEN_EMPEZO_POR_TAMANO'
            );
        }

        const lineas = await ContenedorJuego.count({ where: { orden_id: orden.id }, transaction: t });
        if (lineas > 0) {
            throw errorConCodigo(
                409,
                'La orden ya tiene juegos o entradas cargadas: quítelos antes de cambiar cómo se cobran los juegos.',
                'ORDEN_CON_JUEGOS'
            );
        }

        // ⚠ Quién cambió el modo no queda registrado: no hay bitácora todavía (#46, #66)
        await orden.update({ modo_juegos: modo }, { transaction: t });
        return orden;
    });
}

module.exports = { cargarPersonas, cargarPersonasEnOrden, cambiarModo, MODOS, TIPOS_DE_LINEA, MAXIMO_PERSONAS };
