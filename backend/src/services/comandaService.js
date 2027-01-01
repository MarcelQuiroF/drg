const { ContenedorProducto, Producto, Orden, Mesa, Jornada, sequelize } = require('../models');
const { Op } = require('sequelize');
const { bloquearOrden, errorConEstado } = require('../utils/orderUtils');
// El día tiene que estar abierto (#34): candado de la jornada, siempre antes que la orden
const { bloquearDiaAbierto } = require('../utils/jornada');
const { normalizarComentario } = require('../utils/comentario');
const { ZONAS_PRODUCTO, normalizarZona, zonasQueVe, zonasQuePrepara } = require('../config/zonasProducto');
const { ESTADOS, PASO_DE_ENTREGA, esPasoDePreparacion, contadores } = require('../config/estadosComanda');
const avisosService = require('./avisosService');
const { etiquetarMesas } = require('./etiquetaMesaService');

const MAX_ENTERO = 2_147_483_647;

// Lo que ve la pantalla de cocina, de cafetería o del mesero (#204). Sin precios ni totales: cocina
// y cafetería no los necesitan (mínimo privilegio), y el mesero los ve en la orden.
function aComanda(linea) {
    const mesa = linea.Orden?.Mesa;
    return {
        id: linea.id,
        orden_id: linea.orden_id,
        mesa: mesa ? { id: mesa.id, nombre: mesa.nombre, numero: mesa.numero } : null,
        producto: { id: linea.Producto.id, nombre: linea.Producto.nombre, zona: linea.Producto.zona },
        comentario: normalizarComentario(linea.comentario),
        cantidad: linea.cantidad,
        ...contadores(linea),
        pedido_en: linea.createdAt,
        orden_pagada: Boolean(linea.Orden?.finalizado)
    };
}

// El producto se incluye con paranoid: false: un producto borrado del catálogo con unidades
// pendientes sigue en la comanda, porque el pedido ya está hecho (hallazgo de la 4.1, #33).
const incluirProducto = (where) => ({
    model: Producto,
    attributes: ['id', 'nombre', 'zona'],
    paranoid: false,
    ...(where ? { where, required: true } : {})
});

function zonasPedidas(rol, zona) {
    const permitidas = zonasQueVe(rol);
    if (zona === undefined || zona === null || zona === '') return permitidas;
    const normalizada = normalizarZona(zona);
    if (!ZONAS_PRODUCTO.includes(normalizada)) {
        const error = errorConEstado(400, `La zona tiene que ser una de: ${ZONAS_PRODUCTO.join(', ')}.`);
        error.datos = { codigo: 'ZONA_INVALIDA' };
        throw error;
    }
    // Cocina y cafetería reciben solo su zona, aunque pidan otra (#204): el filtro lo pone el servidor
    return permitidas.includes(normalizada) ? [normalizada] : permitidas;
}

// Líneas con unidades que todavía no están en Entregado
const conUnidadesSinEntregar = () => ({
    [ESTADOS.ENTREGADO]: { [Op.lt]: sequelize.col('ContenedorProducto.cantidad') }
});

// Lo que falta entregar (#33, #204): líneas con unidades sin entregar de las órdenes en curso y, con
// el día abierto, también de las que se cobraron en ese día, marcadas orden_pagada. Si una mesa paga
// antes de que salga su comida, la cocina no la pierde de vista. ⚠ Propuesta del plan de la PWA,
// pendiente de definir con el dueño (P-34). No aparecen las de una orden borrada (paranoid, INNER
// JOIN) ni las cobradas de días anteriores.
async function listar({ rol, zona } = {}) {
    const zonas = zonasPedidas(rol, zona);
    const jornada = await Jornada.findOne({ where: { cerrada_en: null } });

    const ordenEnCurso = { finalizado: false };
    const whereOrden = jornada
        ? { [Op.or]: [ordenEnCurso, { finalizado: true, cobrada_en: { [Op.gte]: jornada.abierta_en } }] }
        : ordenEnCurso;

    const lineas = await ContenedorProducto.findAll({
        where: conUnidadesSinEntregar(),
        include: [
            incluirProducto({ zona: { [Op.in]: zonas } }),
            {
                model: Orden,
                attributes: ['id', 'finalizado'],
                required: true,
                where: whereOrden,
                include: [{ model: Mesa, attributes: ['id', 'nombre', 'numero'] }]
            }
        ],
        order: [
            ['createdAt', 'ASC'],
            ['id', 'ASC']
        ]
    });

    const comandas = lineas.map(aComanda);
    await etiquetarMesas(comandas.map((c) => c.mesa));
    return { dia_abierto: Boolean(jornada), comandas };
}

// Lo que quedó sin entregar de las órdenes cobradas desde que abrió el día (#346, RF-64), para el aviso del
// cierre: a esa altura no hay órdenes abiertas. `cantidad` son solo las unidades que faltan. Lo pedido sin
// internet entra como entregado (ADR-016) y no sale. Con paranoid: false la mesa y el producto conservan su
// nombre aunque ya no estén en uso. Se llama con la jornada bloqueada FOR UPDATE: marcar "Entregado" la pide
// FOR SHARE (mover), así que nadie cambia esta lista mientras se cierra.
async function sinEntregarDesde(apertura, { transaction }) {
    const lineas = await ContenedorProducto.findAll({
        where: conUnidadesSinEntregar(),
        include: [
            incluirProducto(),
            {
                model: Orden,
                attributes: ['id'],
                required: true,
                where: { finalizado: true, cobrada_en: { [Op.gte]: apertura } },
                include: [{ model: Mesa, attributes: ['id', 'nombre', 'numero'], paranoid: false }]
            }
        ],
        order: [
            ['orden_id', 'ASC'],
            ['id', 'ASC']
        ],
        transaction
    });
    const faltan = lineas.map((linea) => {
        const { mesa, producto, cantidad, entregado } = aComanda(linea);
        return { id: linea.id, orden_id: linea.orden_id, mesa, producto, cantidad: cantidad - entregado };
    });
    await etiquetarMesas(
        faltan.map((f) => f.mesa),
        { transaction }
    );
    return faltan;
}

function errorDeDatos(codigo, mensaje) {
    const error = errorConEstado(400, mensaje);
    error.datos = { codigo };
    return error;
}

function leerId(id) {
    const numero = Number(id);
    if (!Number.isInteger(numero) || numero < 1 || numero > MAX_ENTERO) {
        throw errorDeDatos('COMANDA_INVALIDA', 'El id de la comanda no es válido.');
    }
    return numero;
}

function leerCantidad(cantidad) {
    if (!Number.isInteger(cantidad) || cantidad < 1 || cantidad > MAX_ENTERO) {
        throw errorDeDatos('CANTIDAD_INVALIDA', 'La cantidad tiene que ser un número entero positivo.');
    }
    return cantidad;
}

const leerEstado = (estado) => (typeof estado === 'string' ? estado.trim().toUpperCase() : null);

// Mueve `cantidad` unidades de la línea `id` del estado `desde` al estado `hacia`.
//
// Concurrencia (#124, #204): bloquea la jornada (FOR SHARE) y después la orden (FOR UPDATE), en el
// orden de siempre, y recién entonces lee la línea. Con la orden bloqueada, las demás operaciones
// sobre la misma orden (otro cocinero, el mesero que cambia la cantidad o quita la línea, el cobro)
// esperan su turno, y esta ve lo que confirmó la anterior.
//
// Precondición (compare-and-set): la petición dice desde dónde mueve y cuántas unidades. Si cuando le
// toca ya no hay esas unidades en `desde` (otro cocinero las movió, el mesero bajó la cantidad),
// responde 409 COMANDA_CAMBIO con los contadores actuales y no mueve nada. Sin la precondición, dos
// toques de "Listo" sobre la misma unidad la moverían dos veces, o moverían otra.
//
// `zonas`: en cuáles puede mover quien lo pide. Es obligatorio: una operación nueva que lo olvide falla, en
// lugar de dejar pasar cualquier zona.
async function mover(id, { desde, hacia, cantidad, zonas }) {
    return await sequelize.transaction(async (t) => {
        await bloquearDiaAbierto(t);

        // Se busca dos veces: la primera solo para saber de qué orden es; la segunda, con la orden ya
        // bloqueada, para trabajar con la versión que dejó la operación anterior (o ver que la quitaron).
        const sinBloqueo = await ContenedorProducto.findByPk(id, { transaction: t });
        if (!sinBloqueo) throw comandaNoExiste();
        // La cocina puede seguir moviendo lo de una orden ya cobrada: lo que se cobró se entrega
        await bloquearOrden(sinBloqueo.orden_id, t, { abierta: false });
        const linea = await ContenedorProducto.findByPk(id, { include: [incluirProducto()], transaction: t });
        if (!linea) throw comandaNoExiste();

        if (!zonas.includes(linea.Producto.zona)) {
            const error = errorConEstado(403, 'Esta comanda es de otra zona.');
            error.datos = { codigo: 'ZONA_AJENA', zona: linea.Producto.zona };
            throw error;
        }

        if (linea[ESTADOS[desde]] < cantidad) {
            const error = errorConEstado(
                409,
                'La comanda cambió mientras tanto: actualiza la pantalla y vuelve a intentarlo.'
            );
            error.datos = { codigo: 'COMANDA_CAMBIO', comanda: { cantidad: linea.cantidad, ...contadores(linea) } };
            throw error;
        }

        await linea.update(
            {
                [ESTADOS[desde]]: linea[ESTADOS[desde]] - cantidad,
                [ESTADOS[hacia]]: linea[ESTADOS[hacia]] + cantidad
            },
            { transaction: t }
        );

        const actualizada = await ContenedorProducto.findByPk(id, {
            include: [
                incluirProducto(),
                {
                    model: Orden,
                    attributes: ['id', 'finalizado'],
                    include: [{ model: Mesa, attributes: ['id', 'nombre', 'numero'] }]
                }
            ],
            transaction: t
        });
        const comanda = aComanda(actualizada);
        await etiquetarMesas([comanda.mesa], { transaction: t });
        return comanda;
    });
}

function comandaNoExiste() {
    const error = errorConEstado(404, 'La comanda no existe.');
    error.datos = { codigo: 'COMANDA_NO_EXISTE' };
    return error;
}

// Cocina y cafetería: Pendiente, En preparación y Listo, con el deshacer de un paso, solo en su zona
// (el ADMIN, en todas). Cualquier otro salto, 400 TRANSICION_INVALIDA.
async function preparar(id, datos, rol) {
    const idComanda = leerId(id);
    const { desde, hacia, cantidad } = datos ?? {};
    const origen = leerEstado(desde);
    const destino = leerEstado(hacia);
    if (!esPasoDePreparacion(origen, destino)) {
        throw errorDeDatos(
            'TRANSICION_INVALIDA',
            'Ese cambio no se puede hacer: cocina y cafetería mueven entre PENDIENTE, PREPARANDO y LISTO, un paso a la vez o de PENDIENTE a LISTO.'
        );
    }
    const comanda = await mover(idComanda, {
        desde: origen,
        hacia: destino,
        cantidad: leerCantidad(cantidad),
        zonas: zonasQuePrepara(rol)
    });
    // Sin await y ya fuera de la transacción: avisar al celular del mesero no frena ni deshace el cambio (#386)
    if (destino === 'LISTO') avisosService.avisarListo(comanda);
    return comanda;
}

// De Listo a Entregado, o al revés con deshacer: true. El mesero, el cajero y el admin, de cualquier zona;
// cocina y cafetería, solo de la suya (#423, ADR-020).
async function entregar(id, datos, rol) {
    const idComanda = leerId(id);
    const { cantidad, deshacer = false } = datos ?? {};
    if (typeof deshacer !== 'boolean') {
        throw errorDeDatos('TRANSICION_INVALIDA', 'deshacer tiene que ser true o false.');
    }
    const [listo, entregado] = PASO_DE_ENTREGA;
    return await mover(idComanda, {
        desde: deshacer ? entregado : listo,
        hacia: deshacer ? listo : entregado,
        cantidad: leerCantidad(cantidad),
        zonas: zonasQueVe(rol)
    });
}

module.exports = { listar, sinEntregarDesde, preparar, entregar };
