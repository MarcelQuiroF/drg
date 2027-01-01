const {
    Orden,
    Mesa,
    Piso,
    Descuento,
    OrdenDescuento,
    ContenedorProducto,
    ContenedorJuego,
    sequelize,
    Reserva,
    Cliente
} = require('../models');
const { etiquetarMesas } = require('./etiquetaMesaService');
const configuracionService = require('./configuracionService');
const { leerVentanas } = require('./vencimientoReservasService');
const puntosService = require('./puntosService');
const { agregarItemEnTransaccion } = require('./contenedorProductoService');
const { prestarJuego } = require('./contenedorJuegoService');
const { cargarPersonasEnOrden, MAXIMO_PERSONAS } = require('./entradaService');
const { leerComentario } = require('../utils/comentario');
const { permisosDe } = require('../config/permisos');

const {
    bloquearOrden,
    actualizarTotalOrden,
    errorConEstado,
    pagadoDeOrden,
    contarCobros,
    unidadesEmpezadas,
    unidadesPagadas,
    leerTotales,
    lineasDeTotal,
    descuentoDeTotal
} = require('../utils/orderUtils');
const { calcularTotales, claveDeLinea, nominal } = require('../utils/totales');
const { aCentavos, aBs, textoBs, montoEnCentavos } = require('../utils/dinero');
const crypto = require('crypto');
const { UniqueConstraintError } = require('sequelize');
// El día tiene que estar abierto (#34): candado de la jornada, siempre antes que los demás
const { bloquearDiaAbierto } = require('../utils/jornada');
const {
    leerClave: leerClaveIdempotencia,
    huellaDe: huellaIdempotencia,
    errorClaveUsada,
    conIdempotencia
} = require('../utils/idempotencia');
const { Op } = require('sequelize');

// Abre una orden en una mesa libre o reservada. La fila de la mesa se lee con bloqueo
// (SELECT … FOR UPDATE): si llegan dos pedidos a la vez para la misma mesa (doble clic,
// dos meseros), el segundo espera a que el primero termine y después ve la mesa ocupada.
// Sin el bloqueo, con READ COMMITTED los dos leían la mesa libre y abrían dos órdenes (#45).
//
// #282 (ADR-016, decisión 14): con `clave`, un reintento (respuesta perdida, doble clic) responde la
// orden que ya abrió, con `repetido: true`, en lugar de "la mesa ya está ocupada". La misma clave en
// otra mesa es 409 CLAVE_USADA. Devuelve { orden, repetido }.
// `empleadoId` es quien la abre, de la sesión (#46, RF-13). Un reintento no lo cambia: la orden la abrió el
// primer pedido.
// `reservaId` es la reserva que el personal confirmó (#49): "es el cliente de la reserva". No entra en la huella
// de la clave: la clave identifica la apertura de esa mesa, y el aviso de la reserva no llegó a abrir nada.
// `primerItem` (#549) es lo primero que se pide: se guarda en la misma transacción que la orden. Si se rechaza
// (juego sin tamaño, producto agotado…), la mesa sigue libre y la reserva, pendiente. Sí entra en la huella: así
// un reintento con otro producto no responde "ya estaba" sin haberlo agregado.
async function crearOrden(
    mesaId,
    empleadoId,
    { clave: claveRecibida, reservaId: reservaRecibida, primerItem: itemRecibido } = {}
) {
    const reservaId = leerReservaConfirmada(reservaRecibida);
    const primerItem = leerPrimerItem(itemRecibido);
    const clave = leerClaveIdempotencia(claveRecibida, 'de la orden');
    const huella = clave
        ? huellaIdempotencia({ mesa: Number(mesaId), ...(primerItem ? { primer_item: primerItem } : {}) })
        : null;
    const revisar = (t) => buscarOrdenRepetida(clave, huella, t);

    return conIdempotencia({
        clave,
        restriccion: 'orden_clave_unica',
        revisar,
        trabajo: (t) => abrirOrden(mesaId, { empleadoId, reservaId, primerItem, clave, huella, revisar }, t)
    });
}

function leerReservaConfirmada(valor) {
    if (valor == null) return null;
    const id = Number(valor);
    if (!Number.isInteger(id) || id <= 0) throw errorConEstado(400, 'La reserva (reserva_id) no es válida.');
    return id;
}

const MAXIMO_ENTERO = 2_147_483_647;
const esEnteroEntre = (valor, minimo, maximo) => Number.isInteger(valor) && valor >= minimo && valor <= maximo;

// Lo primero que se pide, con la misma forma que su ruta pero sin la orden: { producto_id, cantidad, comentario },
// { juego_id, cantidad, comentario } o { personas }. Uno solo de los tres (400).
function leerPrimerItem(item) {
    if (item === undefined || item === null) return null;
    const campos = ['producto_id', 'juego_id', 'personas'].filter((campo) => item[campo] !== undefined);
    if (campos.length !== 1) {
        throw errorConEstado(400, 'El primer ítem (primer_item) lleva producto_id, juego_id o personas: uno solo.');
    }
    const [campo] = campos;
    if (campo === 'personas') {
        if (!esEnteroEntre(item.personas, 1, MAXIMO_PERSONAS)) {
            throw errorConEstado(400, `Las personas con entrada van de 1 a ${MAXIMO_PERSONAS} al abrir la orden.`);
        }
        return { personas: item.personas };
    }
    if (!esEnteroEntre(item[campo], 1, MAXIMO_ENTERO)) {
        throw errorConEstado(400, `El ${campo} del primer ítem no es válido.`);
    }
    if (!esEnteroEntre(item.cantidad, 1, MAXIMO_ENTERO)) {
        throw errorConEstado(400, 'La cantidad del primer ítem tiene que ser un número entero mayor que 0.');
    }
    return { [campo]: item[campo], cantidad: item.cantidad, comentario: leerComentario(item.comentario) };
}

// Guarda el primer ítem con las mismas funciones que su ruta: las mismas reglas, precios y mensajes
async function guardarPrimerItem(orden, primerItem, t) {
    if (primerItem.personas !== undefined) return cargarPersonasEnOrden(orden, primerItem.personas, t);
    const datos = { ...primerItem, orden_id: orden.id };
    return datos.juego_id === undefined ? agregarItemEnTransaccion(datos, t) : prestarJuego(datos, {}, t);
}

// Si la clave ya abrió una orden: en la misma mesa y con el mismo primer ítem es un reintento (devuelve esa
// orden, aunque después se haya cobrado o borrado); si no, 409.
async function buscarOrdenRepetida(clave, huella, transaction) {
    const orden = await Orden.findOne({ where: { clave }, paranoid: false, transaction });
    if (!orden) return null;
    if (orden.huella !== huella) {
        throw errorClaveUsada('Esa clave ya se usó para abrir una mesa con otro pedido: vuelve a elegir la mesa.');
    }
    return { orden, repetido: true };
}

async function abrirOrden(mesaId, { empleadoId, reservaId, primerItem, clave, huella, revisar }, t) {
    await bloquearDiaAbierto(t);
    const mesa = await Mesa.findByPk(mesaId, { transaction: t, lock: t.LOCK.UPDATE });
    if (!mesa) throw errorConEstado(404, 'La mesa no existe.');

    // #282: si el original estaba en curso en esta mesa, este reintento esperó en el bloqueo de la
    // mesa y ahora lo ve: responde como reintento en lugar de "la mesa ya está ocupada"
    if (clave) {
        const repetida = await revisar(t);
        if (repetida) return repetida;
    }

    if (!mesa.activo) throw errorConEstado(409, 'La mesa está desactivada.');

    const piso = await Piso.findByPk(mesa.piso_id, { transaction: t });
    if (!piso || !piso.activo) throw errorConEstado(409, 'El piso de la mesa está desactivado.');

    // `estado` es un resumen; lo que no se puede repetir es una orden abierta en la mesa
    const abiertas = await Orden.count({ where: { mesa_id: mesa.id, finalizado: false }, transaction: t });
    if (mesa.estado === 1 || abiertas > 0) {
        throw errorConEstado(409, 'La mesa ya está ocupada y con orden abierta.');
    }

    // #231 (D5): la orden se queda con el modo de cobro de juegos y el precio de la entrada que tiene
    // el local al abrirla; si el admin los cambia después, esta orden no cambia. Los dos se leen en
    // UNA consulta, sin bloquearlos: si el admin los cambia en el mismo instante, la orden toma la
    // configuración de antes o la de después, completa, nunca el modo nuevo con el precio viejo.
    const { modo_cobro_juegos: modo, precio_entrada: centavosEntrada } = await configuracionService.leer(
        ['modo_cobro_juegos', 'precio_entrada'],
        { transaction: t }
    );

    // #250 (D8 de #244): la llegada se marca antes de crear la orden para que la orden nazca con
    // su reserva, en el mismo INSERT. Va en esta transacción: si algo falla, ni la reserva queda
    // en LLEGO ni la orden existe.
    const reserva = await registrarLlegadaConfirmada(mesa.id, reservaId, t);

    const nuevaOrden = await Orden.create(
        {
            mesa_id: mesa.id,
            abierta_por: empleadoId,
            total: 0,
            finalizado: false,
            modo_juegos: modo,
            // NULL si empezó por tamaño: así se sabe que no puede pasar a entrada (D7)
            precio_entrada: modo === 'ENTRADA' ? configuracionService.centavosATexto(centavosEntrada) : null,
            reserva_id: reserva ? reserva.id : null,
            clave,
            huella
        },
        { transaction: t }
    );

    await mesa.update({ estado: 1 }, { transaction: t });

    // #549: si el primer ítem se rechaza, el error deshace todo lo anterior
    if (primerItem) {
        await guardarPrimerItem(nuevaOrden, primerItem, t);
        await nuevaOrden.reload({ transaction: t }); // el total ya incluye el ítem
    }

    return { orden: nuevaOrden, repetido: false };
}

async function listarOrdenes(filtros = {}) {
    const whereClause = {};

    if (filtros.finalizado !== undefined) {
        whereClause.finalizado = filtros.finalizado === 'true';
    } else {
        whereClause.finalizado = false;
    }

    if (filtros.mesa_id) {
        whereClause.mesa_id = filtros.mesa_id;
    }

    const ordenes = await Orden.findAll({
        where: whereClause,
        include: [
            {
                model: Mesa,
                attributes: ['id', 'nombre', 'numero', 'piso_id']
            }
        ],
        order: [['createdAt', 'DESC']]
    });
    await etiquetarMesas(ordenes.map((orden) => orden.Mesa));
    return ordenes;
}

// Lo que se muestra de la reserva de una orden: cuándo era, para cuántos y de qué cliente
const RESERVA_DE_ORDEN = ['id', 'hora', 'estado', 'cantidad_personas', 'cliente_id'];

async function obtenerOrdenPorId(id) {
    const orden = await Orden.findByPk(id, {
        include: [
            { model: Mesa },
            // #250: de qué reserva vino (null si no vino de una o si la orden es de antes del cambio).
            // paranoid: false para que el dato no desaparezca si algún día se borra la reserva.
            { model: Reserva, attributes: RESERVA_DE_ORDEN, paranoid: false }
        ]
    });
    await etiquetarMesas([orden?.Mesa]);
    return orden;
}

// Borrar una orden (#44) es quitar todos sus ítems de una vez, con las mismas reglas que quitar
// cada uno: nada cobrado y nada que cocina ya haya empezado. Antes se borraba solo la orden y sus
// ítems, juegos y descuentos quedaban vivos, apuntando a una orden que ya no existía.
// Una orden cerrada no se borra: sus ítems y descuentos son el registro de lo que se vendió.
// #249 (D5): si un descuento tiene un canje, sus monedas vuelven al cliente en la misma transacción.
async function eliminarOrden(id, empleado = {}) {
    return await sequelize.transaction(async (t) => {
        // Bloquea la orden antes de leer sus ítems (#124); 404 si no existe, 409 si ya se cerró
        const orden = await bloquearOrden(id, t);

        // #36: borrar una orden con cobros hacía desaparecer su dinero del dashboard y del cierre
        if ((await contarCobros(orden.id, t)) > 0) {
            const error = errorConEstado(409, 'La orden tiene cobros registrados: anúlalos antes de borrarla.');
            error.datos = { codigo: 'ORDEN_CON_COBROS' };
            throw error;
        }

        const productos = await ContenedorProducto.findAll({ where: { orden_id: orden.id }, transaction: t });
        const empezadas = productos.reduce((suma, linea) => suma + unidadesEmpezadas(linea), 0);
        if (empezadas > 0) {
            const preparados =
                empezadas === 1
                    ? 'Ya se empezó a preparar 1 producto'
                    : `Ya se empezaron a preparar ${empezadas} productos`;
            const error = errorConEstado(
                409,
                `${preparados}: la orden no se puede borrar. Si no se van a cobrar, usa Descuento y escribe el motivo.`
            );
            error.datos = { codigo: 'ITEM_EN_PREPARACION', empezadas };
            throw error;
        }

        // Borrado lógico de todo lo que cuelga de la orden, en la misma transacción
        const descuentoIds = (
            await OrdenDescuento.findAll({
                where: { orden_id: orden.id },
                attributes: ['descuento_id'],
                transaction: t
            })
        ).map((od) => od.descuento_id);
        // #249: borrar un canje pide el mismo permiso que quitar su descuento (D7)
        const conCanje = await puntosService.descuentosConCanje(descuentoIds, t);
        if (conCanje.length > 0) exigirPermisoDeCanje(empleado, 'La orden tiene un canje de Dragomonedas');
        await ContenedorProducto.destroy({ where: { orden_id: orden.id }, transaction: t });
        await ContenedorJuego.destroy({ where: { orden_id: orden.id }, transaction: t });
        await OrdenDescuento.destroy({ where: { orden_id: orden.id }, transaction: t });
        if (descuentoIds.length > 0) {
            await Descuento.destroy({ where: { id: { [Op.in]: descuentoIds } }, transaction: t });
        }

        // ⚠ Quién borró la orden no queda registrado: no hay bitácora todavía (#66, P-21)
        await Mesa.update({ estado: 0 }, { where: { id: orden.mesa_id }, transaction: t });
        // Las monedas vuelven en la misma transacción, con los clientes bloqueados al final (orden de
        // AGENTS.md: jornada → orden → mesa → cliente)
        if (conCanje.length > 0) await puntosService.devolverCanjes(conCanje, empleado.id ?? null, t);
        await orden.destroy({ transaction: t });
        return true;
    });
}

// Largo de descuento.comentario en la base (varchar(255))
const LARGO_MOTIVO = 255;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const RESTRICCION_CLAVE = 'descuento_clave_unica';
const TIPOS_DE_ITEM = Object.freeze({ producto: ContenedorProducto, juego: ContenedorJuego });

function errorConCodigo(status, mensaje, codigo, datos = {}) {
    const error = errorConEstado(status, mensaje);
    error.datos = { codigo, ...datos };
    return error;
}

// #249 (D7): quitar un descuento con canje (o borrar su orden) devuelve monedas, así que pide el mismo
// permiso que canjear, con el rol y el alcance de la sesión: la PWA del mesero (alcance `pedidos`) no
// lo tiene. Se revisa en el servicio y no en la ruta porque depende del descuento, que se lee con la
// orden bloqueada.
function exigirPermisoDeCanje(empleado, contexto) {
    if (permisosDe(empleado?.rol, empleado?.alcance ?? null).includes('puntos.canjear')) return;
    throw errorConCodigo(
        403,
        `${contexto}: eso se hace en la caja, con el permiso de canjear Dragomonedas (puntos.canjear).`,
        'CANJE_REQUIERE_PERMISO',
        { permiso: 'puntos.canjear' }
    );
}

// Porcentaje entero de 1 a 100, o monto mayor a 0 con hasta 2 decimales (400). Antes llegaban a la
// base sin revisar: un 12.5 % o un 150 % fallaban recién al guardar.
function leerValor({ porcentaje, monto }) {
    if (monto !== undefined && monto !== null && monto !== '' && Number(monto) !== 0) {
        const centavos = montoEnCentavos(monto);
        if (centavos === null)
            throw errorConEstado(400, 'El monto del descuento tiene que ser mayor a 0, con hasta 2 decimales.');
        return { monto: centavos, porcentaje: 0 };
    }
    const p = Number(porcentaje);
    if (!Number.isInteger(p) || p < 1 || p > 100) {
        throw errorConEstado(400, 'El porcentaje del descuento tiene que ser un número entero de 1 a 100.');
    }
    return { monto: 0, porcentaje: p };
}

// item: { tipo: 'producto' | 'juego', id } (la entrada por persona es una línea de juegos). Sin item, el
// descuento es de toda la cuenta.
function leerItem(item) {
    if (item === undefined || item === null) return null;
    const tipo = item?.tipo;
    const id = Number(item?.id);
    if (!Object.hasOwn(TIPOS_DE_ITEM, tipo) || !Number.isSafeInteger(id) || id <= 0) {
        throw errorConEstado(
            400,
            'El producto o juego del descuento se indica con { tipo: "producto" o "juego", id }.'
        );
    }
    return { tipo, id };
}

// clave: opcional, un UUID que genera el POS al abrir el diálogo y reusa en cada reintento (H2)
function leerClave(clave) {
    if (clave === undefined || clave === null) return null;
    if (typeof clave !== 'string' || !UUID.test(clave)) {
        throw errorConEstado(400, 'La clave del descuento tiene que ser un UUID.');
    }
    return clave.toLowerCase();
}

// SHA-256 de lo que se pidió: dos reintentos con lo mismo tienen la misma huella. `confirmar` no entra:
// reintentar con "Aplicar igual" algo que ya se guardó es el mismo descuento.
const huellaDe = (contenido) => crypto.createHash('sha256').update(JSON.stringify(contenido)).digest('hex');

// Si la clave ya se usó: en la misma orden, con lo mismo y del mismo empleado es un reintento (devuelve
// el descuento guardado, aunque después se haya quitado); con otra cosa, 409 CLAVE_USADA.
async function buscarDescuentoRepetido(clave, huella, empleadoId, transaction) {
    const descuento = await Descuento.findOne({ where: { clave }, paranoid: false, transaction });
    if (!descuento) return null;
    if (descuento.huella !== huella || descuento.empleado_id !== (empleadoId ?? null)) {
        throw errorConCodigo(
            409,
            'Esa clave ya se usó para otro descuento: cierra la ventana y ábrela de nuevo.',
            'CLAVE_USADA'
        );
    }
    return { descuento, repetido: true };
}

// Motivo e ítem (400): lo que comparten un descuento y un canje
function leerMotivoEItem(datos) {
    const motivo = String(datos.comentario ?? '').trim();
    if (!motivo) throw errorConEstado(400, 'El motivo del descuento es obligatorio (RN-06).');
    if (motivo.length > LARGO_MOTIVO) {
        throw errorConEstado(400, `El motivo no puede tener más de ${LARGO_MOTIVO} caracteres.`);
    }
    return { motivo, item: leerItem(datos.item) };
}

// Motivo, valor e ítem de un descuento (400)
const leerDescuento = (datos) => ({ ...leerMotivoEItem(datos), valor: leerValor(datos) });

// RN-06 (#39): todo descuento lleva un motivo y guarda quién lo aplicó. Sin tope ni autorización:
// el control lo hace el administrador después (GET /descuentos). Si el descuento supera lo que
// queda por pagar, la orden quedaría en 0: se avisa (409 DESCUENTO_SUPERA_TOTAL) y solo se aplica
// si el pedido vuelve con confirmar = true.
// #36: "lo que queda por pagar" es el total menos lo ya cobrado. Si la orden tiene cobros y el
// descuento la dejaría por debajo de lo pagado, 409 PAGADO_SUPERA_TOTAL sin opción de confirmar
// (hay que anular un cobro primero). Un descuento igual a lo que falta se aplica directo y la caja
// cierra la cuenta sin pago.
// #248: con `item` el descuento es de una línea (D1, D3); con `clave`, un reintento no crea otro (H2).
// Devuelve { descuento, repetido }.
async function aplicarDescuento(ordenId, datos) {
    const { motivo, valor, item } = leerDescuento(datos);
    const clave = leerClave(datos.clave);
    const empleadoId = datos.empleadoId ?? null;
    const pedido = { motivo, valor, item, empleadoId, confirmar: datos.confirmar === true };

    if (!clave) return sequelize.transaction((t) => crearDescuento(ordenId, pedido, t));

    // Idempotencia, como en los pedidos de la PWA (#202) y las Dragomonedas (#164):
    // 1. Antes de bloquear nada busca la clave: un reintento de algo ya guardado responde enseguida.
    // 2. Después de bloquear la orden la vuelve a buscar: si el original estaba en curso, el reintento
    //    esperó en el mismo bloqueo y ahora lo ve.
    // 3. Si aun así dos llegan juntos, el UNIQUE de la clave hace fallar al segundo: se atrapa y se
    //    responde como en el paso 1.
    const huella = huellaDe({ orden: String(ordenId), motivo, ...valor, item });
    const revisar = (t) => buscarDescuentoRepetido(clave, huella, empleadoId, t);
    const conClave = { ...pedido, clave, huella, revisar };
    try {
        return await sequelize.transaction(async (t) => (await revisar(t)) || crearDescuento(ordenId, conClave, t));
    } catch (error) {
        if (error instanceof UniqueConstraintError && error.parent?.constraint === RESTRICCION_CLAVE) {
            const repetido = await sequelize.transaction((t) => revisar(t));
            if (repetido) return repetido;
        }
        throw error;
    }
}

// `valor` es el del descuento ({ monto, porcentaje }), o null en un canje: ahí se calcula con las monedas
async function crearDescuento(
    ordenId,
    { motivo, valor: valorPedido, item, empleadoId, confirmar, clave, huella, revisar, canje, fecha },
    t
) {
    // El descuento por porcentaje se calcula sobre el subtotal: con la orden bloqueada, incluye
    // los ítems que se agregaron justo antes (#124)
    const orden = await bloquearOrden(ordenId, t);
    if (revisar) {
        const repetido = await revisar(t);
        if (repetido) return repetido;
    }

    // #249: el canje bloquea al cliente DESPUÉS de la orden (jornada → orden → cliente) y revisa el saldo
    // antes de validar el descuento, así quien cobra no confirma un descuento que después no se puede pagar
    let cliente = null;
    let reglas = null;
    if (canje) {
        reglas = await puntosService.reglasDeOrden(orden, t);
        // ⚠ D12 (P-45): en modo entrada, solo si el administrador prendió el interruptor
        if (!reglas.permitidas) {
            throw errorConCodigo(
                409,
                'Esta orden cobra los juegos con entrada por persona: el canje de Dragomonedas no está habilitado para estas órdenes.',
                'CANJE_EN_MODO_ENTRADA'
            );
        }
        cliente = await puntosService.bloquearClienteParaCanje(canje.telefono, canje.puntos, t);
    }

    // #44: una orden sin productos ni juegos no lleva descuentos (quedaría solo con descuentos)
    const totales = await leerTotales(orden.id, t);
    if (totales.productos.length + totales.juegos.length === 0) {
        throw errorConCodigo(
            409,
            'La orden no tiene productos ni juegos: agrega uno antes del descuento.',
            'ORDEN_SIN_ITEMS'
        );
    }

    const pagado = await pagadoDeOrden(orden.id, t);
    const porPagar = aCentavos(orden.total) - pagado;

    // #382: un canje descuenta monedas × valor, sin pasar de lo que queda (de la línea o de la cuenta)
    let valor = valorPedido;
    let sobra = 0;
    const calcularCanje = (queda) => {
        const calculado = puntosService.descuentoDelCanje(canje.puntos, reglas.valor, queda);
        valor = { monto: calculado.monto, porcentaje: 0 };
        sobra = calculado.sobra;
    };

    // #248 (D2, D3): un descuento por ítem baja su línea; uno general, el subtotal neto
    let enBs;
    if (item) {
        const linea = await TIPOS_DE_ITEM[item.tipo].findOne({
            where: { id: item.id, orden_id: orden.id },
            transaction: t
        });
        if (!linea) {
            throw errorConCodigo(400, `El ${item.tipo} ${item.id} no es de esta orden.`, 'ITEM_DE_OTRA_ORDEN');
        }
        // No se cambia lo que debía pagar alguien que ya pagó unidades de esta línea
        const pagadas = await unidadesPagadas(linea, t);
        if (pagadas > 0) {
            throw errorConCodigo(
                409,
                `Ya se cobraron ${pagadas} unidad(es) de este producto o juego: anula ese cobro antes de ponerle un descuento propio.`,
                'ITEM_PAGADO',
                { pagadas }
            );
        }
        const deLaLinea = totales.lineas[claveDeLinea(item.tipo, item.id)];
        if (canje) calcularCanje(deLaLinea.neto);
        enBs = nominal(valor, deLaLinea.bruto);
        // Sin "aplicar igual". Un canje no llega aquí: ya viene con el máximo de la línea y su propio aviso
        if (enBs > deLaLinea.neto) {
            throw errorConCodigo(
                409,
                `El descuento (${textoBs(enBs)}) supera lo que le queda a ese producto o juego (${textoBs(deLaLinea.neto)}).`,
                'DESCUENTO_SUPERA_ITEM',
                { descuento_bs: aBs(enBs), queda_item: aBs(deLaLinea.neto) }
            );
        }
    } else {
        if (canje) calcularCanje(Math.max(0, porPagar));
        enBs = nominal(valor, totales.neto);
    }

    // ¿Supera lo que queda por pagar? Se mira el total que quedaría SIN el tope de 0: por debajo de lo
    // pagado (o de 0, sin cobros) es que supera. Para un descuento general es lo mismo de antes (su
    // valor > total − pagado); para uno por ítem cuenta que el porcentaje general se calcula sobre el
    // neto que queda, así que baja el total menos que su valor.
    const despues = calcularTotales({
        lineas: lineasDeTotal(totales.productos, totales.juegos),
        descuentos: [
            ...totales.descuentos.map(descuentoDeTotal),
            { id: Number.MAX_SAFE_INTEGER, ...valor, linea: item ? claveDeLinea(item.tipo, item.id) : null }
        ]
    });
    const supera = despues.totalSinTope < pagado;
    if (supera && pagado > 0) {
        throw errorConCodigo(
            409,
            `El descuento (${textoBs(enBs)}) supera lo que falta por pagar (${textoBs(porPagar)}) y ` +
                `ya se cobraron ${textoBs(pagado)}: anula un cobro primero.`,
            'PAGADO_SUPERA_TOTAL',
            { descuento_bs: aBs(enBs), por_pagar: aBs(porPagar) }
        );
    }
    if (supera && !confirmar) {
        throw errorConCodigo(
            409,
            `El descuento (${textoBs(enBs)}) supera lo que queda por pagar (${textoBs(porPagar)}): ` +
                'la orden quedaría en Bs 0.00. Confirma para aplicarlo igual.',
            'DESCUENTO_SUPERA_TOTAL',
            { descuento_bs: aBs(enBs), por_pagar: aBs(porPagar) }
        );
    }
    // #382: las monedas no se parten ni dan vuelto; que el cliente lo sepa antes de gastarlas
    if (sobra > 0 && !confirmar) {
        throw errorConCodigo(
            409,
            `Las Dragomonedas valen ${textoBs(enBs + sobra)} y solo se descuentan ${textoBs(enBs)}: ` +
                `se pierden ${textoBs(sobra)}, porque no se da vuelto. Confirma para aplicarlo igual.`,
            'CANJE_CON_SOBRANTE',
            { descuento_bs: aBs(enBs), sobra_bs: aBs(sobra) }
        );
    }

    const nuevoDescuento = await Descuento.create(
        {
            porcentaje: valor.porcentaje,
            monto: aBs(valor.monto).toFixed(2),
            comentario: motivo,
            empleado_id: empleadoId,
            contenedor_producto_id: item?.tipo === 'producto' ? item.id : null,
            contenedor_juego_id: item?.tipo === 'juego' ? item.id : null,
            clave: clave ?? null,
            huella: huella ?? null,
            // #288: un descuento hecho sin internet lleva la hora en que pasó (ADR-016, decisión 4)
            ...(fecha ? { createdAt: fecha } : {})
        },
        { transaction: t }
    );

    await OrdenDescuento.create({ orden_id: orden.id, descuento_id: nuevoDescuento.id }, { transaction: t });

    const total = await actualizarTotalOrden(orden.id, t);

    if (!canje) return { descuento: nuevoDescuento, repetido: false };
    const hecho = await puntosService.registrarCanje(
        { cliente, puntos: canje.puntos, descuentoId: nuevoDescuento.id, empleadoId },
        t
    );
    return { descuento: nuevoDescuento, canje: hecho, total, repetido: false };
}

/**
 * POST /ordenes/:id/canjes (#249; D4 a D6 y D10 a D12 del plan de #244; ADR-015). Un descuento (general
 * o de un ítem, con las mismas reglas que POST /ordenes/:id/descuento) más un CANJE que resta monedas a
 * UN número, en una sola transacción: o quedan los dos, o ninguno.
 * - ⚠ El descuento es monedas × valor (#382, P-43; ADR-018): lo calcula el servidor con el valor de la
 *   configuración, y el pedido no trae monto ni porcentaje (400). Nunca pasa de lo que queda: si sobran Bs avisa
 *   (409 CANJE_CON_SOBRANTE, se confirma) y con monedas de más se rechaza (409 MONEDAS_DE_MAS).
 * - ⚠ Sin tope de monedas, solo el saldo y lo que queda por pagar (D11, P-44).
 * - Solo con el día abierto (409 DIA_CERRADO), como la asignación (RN-21).
 * - La clave es obligatoria (UUID del diálogo) y queda en descuento.clave: un reintento con lo mismo
 *   responde 200 `repetido` (aunque después se haya cerrado el día o quitado el descuento); con otra
 *   cosa, 409 CLAVE_USADA.
 * Bloqueos (AGENTS.md): busca la clave → jornada FOR SHARE → orden FOR UPDATE → vuelve a buscar la clave
 * → cliente FOR UPDATE. Si dos reintentos llegan juntos, el UNIQUE de descuento.clave hace fallar al
 * segundo y se responde como reintento. El CHECK (puntos >= 0) de la base frena un saldo negativo aunque
 * una comprobación se escapara.
 * @returns {{ descuento, canje: { operacion_id, telefono, puntos, saldo }, total, repetido }}
 */
async function canjear(ordenId, datos = {}, empleadoId = null) {
    const { motivo, item } = leerMotivoEItem(datos);
    // Se rechaza en lugar de ignorarlo: una pantalla vieja abierta mandaría otros Bs que los que se descuentan
    if (datos.monto !== undefined || datos.porcentaje !== undefined) {
        throw errorConEstado(
            400,
            'El descuento de un canje lo calcula el sistema: manda solo las Dragomonedas. Si la pantalla pide el monto, recárgala.'
        );
    }
    const clave = leerClave(datos.clave);
    if (!clave) {
        throw errorConEstado(400, 'Falta la clave del canje (un UUID que genera la pantalla al abrir el diálogo).');
    }
    const canje = puntosService.leerCanje(datos);
    const huella = huellaDe({ tipo: 'CANJE', orden: String(ordenId), motivo, item, ...canje });

    // Un reintento responde lo que se hizo: el descuento, su canje y el total de la orden de ahora
    const revisar = async (t) => {
        const repetido = await buscarDescuentoRepetido(clave, huella, empleadoId, t);
        if (!repetido) return null;
        const orden = await Orden.findByPk(ordenId, { attributes: ['total'], paranoid: false, transaction: t });
        return {
            ...repetido,
            canje: await puntosService.canjeDeDescuento(repetido.descuento.id, t),
            total: orden ? Number(orden.total) : null
        };
    };
    const pedido = {
        motivo,
        valor: null,
        item,
        empleadoId,
        confirmar: datos.confirmar === true,
        clave,
        huella,
        revisar,
        canje
    };
    try {
        return await sequelize.transaction(async (t) => {
            const repetido = await revisar(t);
            if (repetido) return repetido;
            await bloquearDiaAbierto(t);
            return crearDescuento(ordenId, pedido, t);
        });
    } catch (error) {
        if (error instanceof UniqueConstraintError && error.parent?.constraint === RESTRICCION_CLAVE) {
            const repetido = await sequelize.transaction((t) => revisar(t));
            if (repetido) return repetido;
        }
        throw error;
    }
}

// #251: cada descuento trae `canje` ({ telefono, puntos }) si es un canje de Dragomonedas, o null: el POS
// lo muestra y no ofrece quitarlo a quien no puede devolver las monedas. Solo lee.
async function obtenerDescuentosPorOrden(ordenId) {
    const orden = await Orden.findByPk(ordenId, {
        include: [{ model: Descuento }]
    });
    if (!orden) return [];
    const canjes = await puntosService.canjesDeDescuentos(orden.Descuentos.map((d) => d.id));
    return orden.Descuentos.map((d) => ({ ...d.toJSON(), canje: canjes.get(d.id) ?? null }));
}

// DELETE /ordenes/:ordenId/descuento/:descuentoId. H1 (#248): antes daba de baja el descuento aunque
// fuera de OTRA orden, y solo recalculaba esta: la otra quedaba con un total viejo, más bajo, y se
// cobraba eso. Ahora el descuento se busca en esta orden, con ella bloqueada: si no está, 404 y no
// cambia nada.
// #249 (D5, D7): si el descuento tiene un canje, pide puntos.canjear (403 CANJE_REQUIERE_PERMISO) y
// devuelve las monedas en la misma transacción.
async function removerDescuento(ordenId, descuentoId, empleado = {}) {
    const id = Number(descuentoId);
    if (!Number.isSafeInteger(id) || id <= 0) throw errorConEstado(404, 'El descuento no existe en esta orden.');

    return await sequelize.transaction(async (t) => {
        const orden = await bloquearOrden(ordenId, t);
        await quitarDescuentoDeOrden(orden, id, empleado, t);
        return true;
    });
}

// Quita el descuento `id` de una orden ya bloqueada por quien llama. La usan DELETE
// /ordenes/:ordenId/descuento/:descuentoId y la subida de la cola sin internet (#288).
async function quitarDescuentoDeOrden(orden, id, empleado, t) {
    const vinculo = await OrdenDescuento.findOne({
        where: { orden_id: orden.id, descuento_id: id },
        transaction: t
    });
    const descuento = vinculo ? await Descuento.findByPk(id, { transaction: t }) : null;
    if (!descuento) throw errorConEstado(404, 'El descuento no existe en esta orden o ya se quitó.');

    // #248 (D3): quitar el descuento propio de una línea con unidades pagadas cambiaría lo que debía
    // pagar alguien que ya pagó
    const Modelo = descuento.contenedor_producto_id
        ? ContenedorProducto
        : descuento.contenedor_juego_id
          ? ContenedorJuego
          : null;
    if (Modelo) {
        const linea = await Modelo.findByPk(descuento.contenedor_producto_id ?? descuento.contenedor_juego_id, {
            transaction: t
        });
        const pagadas = linea ? await unidadesPagadas(linea, t) : 0;
        if (pagadas > 0) {
            throw errorConCodigo(
                409,
                `Ya se cobraron ${pagadas} unidad(es) del producto o juego de este descuento: anula ese cobro antes de quitarlo.`,
                'ITEM_PAGADO',
                { pagadas }
            );
        }
    }

    if ((await puntosService.descuentosConCanje([descuento.id], t)).length > 0) {
        exigirPermisoDeCanje(empleado, 'Ese descuento es un canje de Dragomonedas');
        await puntosService.devolverCanjes([descuento.id], empleado.id ?? null, t);
    }

    await OrdenDescuento.destroy({ where: { orden_id: orden.id, descuento_id: id }, transaction: t });
    await descuento.destroy({ transaction: t });

    await actualizarTotalOrden(orden.id, t);
}

// RF-06, RN-12 (#49): si una reserva ya aparta la mesa, la orden solo se abre cuando el personal confirma que es
// ese cliente (`reservaId`). Sin esa confirmación responde 409 MESA_RESERVADA con los datos para preguntar, y no
// cambia nada: antes la reserva pasaba sola a LLEGO y la mesa se le podía dar a otra persona sin que nadie lo notara.
// Se confirma una reserva concreta y no un "sí" suelto: si mientras se preguntaba la cancelaron o la mudaron, el sí
// no vale para otra reserva.
//
// Todas las consultas usan la transacción de crearOrden: si una pidiera otra conexión al pool
// mientras la mesa está bloqueada, con varios pedidos esperando el bloqueo el pool se agota
// y la transacción que tiene el bloqueo no termina nunca (#45).
//
// Devuelve la reserva que pasó a LLEGO (o null) para que la orden la guarde (#250). La reserva se lee
// con bloqueo (FOR UPDATE), después de la mesa: si en ese instante alguien la cancela o la edita, una
// de las dos peticiones espera a la otra y PostgreSQL vuelve a mirar el estado; así la orden nunca
// guarda una reserva que ya no estaba PENDIENTE. Antes el UPDATE ya bloqueaba la misma fila después de
// la mesa: el orden de los bloqueos no cambia.
async function registrarLlegadaConfirmada(mesaId, reservaId, transaction) {
    const { vence, apartaMesa } = await leerVentanas(transaction);

    const reserva = await Reserva.findOne({
        where: {
            mesa_id: mesaId,
            estado: 'PENDIENTE',
            hora: { [Op.between]: [vence, apartaMesa] }
        },
        order: [['hora', 'ASC']],
        transaction,
        lock: transaction.LOCK.UPDATE
    });

    if (!reserva) {
        if (reservaId === null) return null;
        const error = errorConEstado(
            409,
            'Esa reserva ya no está pendiente en esta mesa (la cancelaron, venció, cambió o ya llegó). ' +
                'Revísala y vuelve a abrir la mesa.'
        );
        error.datos = { codigo: 'RESERVA_CAMBIO' };
        throw error;
    }
    if (reserva.id !== reservaId) throw await errorMesaReservada(reserva, transaction);

    return reserva.update({ estado: 'LLEGO' }, { transaction });
}

// Lo justo para preguntar: a nombre de quién, a qué hora y cuántos son. Sin teléfono ni CI.
async function errorMesaReservada(reserva, transaction) {
    const cliente = await Cliente.findByPk(reserva.cliente_id, {
        attributes: ['nombre'],
        paranoid: false,
        transaction
    });
    const nombre = cliente?.nombre ?? null;
    const error = errorConEstado(
        409,
        `La mesa tiene una reserva a las ${horaDe(reserva.hora)}${nombre ? ` a nombre de ${nombre}` : ''}. ` +
            'Confirma que es ese cliente para abrir la orden.'
    );
    error.datos = {
        codigo: 'MESA_RESERVADA',
        reserva: {
            id: reserva.id,
            hora: reserva.hora,
            cantidad_personas: reserva.cantidad_personas,
            cliente: nombre
        }
    };
    return error;
}

const horaDe = (fecha) =>
    new Date(fecha).toLocaleTimeString('es-BO', { hour: '2-digit', minute: '2-digit', hour12: false });

// Cambia las notas de una orden abierta (#41, RF-12: una orden cobrada no se modifica). Bloquea la
// orden antes de mirar si está cobrada (bloquearOrden, como el resto de las rutas que cambian una
// orden, #124): sin el bloqueo, un cobro en curso todavía no confirmado deja ver la orden abierta y
// las notas se guardan igual en una orden que termina cobrada. Solo bloquea la orden (no la
// jornada ni la mesa), así que respeta el orden jornada → orden → mesa del resto del código.
// 404 si la orden no existe y 409 si ya está cobrada (los arma bloquearOrden).
async function actualizarNotasDeOrden(ordenId, nuevasNotas) {
    return sequelize.transaction(async (t) => {
        const orden = await bloquearOrden(ordenId, t);
        await orden.update({ notas: nuevasNotas }, { transaction: t });
        return orden;
    });
}

// Mueve una orden abierta a otra mesa (#38, RF-55, RN-15): todo lo que cuelga de la orden (ítems,
// juegos, descuentos y pagos parciales) va con ella, porque se guarda por orden_id. La mesa de
// origen queda libre y la de destino ocupada.
//
// Bloqueos, siempre en el mismo orden para que dos operaciones no se esperen una a la otra
// (deadlock):
// 1. La orden (bloquearOrden, #124). El cobro y el borrado ya bloquean orden → mesa; si mover
//    bloqueara mesa → orden, se podría trabar con un cobro de la misma orden.
// 2. Las dos mesas, de menor a mayor id. Con dos movimientos cruzados a la vez (la orden de la
//    mesa 3 a la 7 y la de la 7 a la 3), los dos piden primero la 3: el segundo espera y después
//    ve el destino ocupado (409). Si cada uno bloqueara primero "su" mesa, los dos quedarían
//    esperando la del otro y PostgreSQL cortaría uno con un error de deadlock (500).
// Todas las consultas usan la transacción (lección de #45: si no, el pool se agota).
async function moverOrden(ordenId, mesaDestinoId) {
    const destinoId = Number(mesaDestinoId);
    if (!Number.isInteger(destinoId) || destinoId <= 0) {
        throw errorConEstado(400, 'Indique la mesa de destino (mesa_id).');
    }

    return await sequelize.transaction(async (t) => {
        const orden = await bloquearOrden(ordenId, t);
        if (orden.mesa_id === destinoId) throw errorConEstado(400, 'La orden ya está en esa mesa.');

        const mesas = {};
        for (const id of [orden.mesa_id, destinoId].filter((id) => id != null).sort((a, b) => a - b)) {
            mesas[id] = await Mesa.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE, paranoid: false });
        }
        const destino = mesas[destinoId];
        if (!destino || destino.deletedAt) throw errorConEstado(404, 'La mesa de destino no existe.');
        if (!destino.activo) throw errorConEstado(409, 'La mesa de destino está desactivada.');
        const piso = await Piso.findByPk(destino.piso_id, { transaction: t });
        if (!piso || !piso.activo) throw errorConEstado(409, 'El piso de la mesa de destino está desactivado.');

        const abiertas = await Orden.count({ where: { mesa_id: destinoId, finalizado: false }, transaction: t });
        if (destino.estado === 1 || abiertas > 0) throw errorConEstado(409, 'La mesa de destino está ocupada.');

        const reserva = await reservaProxima(destinoId, t);
        if (reserva) {
            throw errorConEstado(409, `La mesa de destino tiene una reserva a las ${horaDe(reserva.hora)}.`);
        }

        // ⚠ Quién movió la orden no queda registrado: no hay bitácora todavía (#66)
        const origen = mesas[orden.mesa_id];
        await orden.update({ mesa_id: destinoId }, { transaction: t });
        await destino.update({ estado: 1 }, { transaction: t });
        if (origen) await origen.update({ estado: 0 }, { transaction: t });

        return orden;
    });
}

// Reserva PENDIENTE de la mesa que todavía puede llegar (RN-15 con la ventana de RN-12): desde las
// que se atrasan sin pasar la tolerancia (minutos_tolerancia) hasta las que empiezan dentro de
// ventana_bloqueo, la misma ventana con la que el sistema separa dos reservas (un grupo se queda
// entre 1 y 2 horas). Decisión de Marcelo (sesión 6.1). Es más larga que la hora desde la que la mesa se aparta.
async function reservaProxima(mesaId, transaction) {
    const { vence, proxima } = await leerVentanas(transaction);

    return Reserva.findOne({
        where: {
            mesa_id: mesaId,
            estado: 'PENDIENTE',
            hora: { [Op.between]: [vence, proxima] }
        },
        order: [['hora', 'ASC']],
        transaction
    });
}

module.exports = {
    crearOrden,
    listarOrdenes,
    obtenerOrdenPorId,
    eliminarOrden,
    aplicarDescuento,
    canjear,
    obtenerDescuentosPorOrden,
    removerDescuento,
    actualizarNotasDeOrden,
    moverOrden,
    // Para la subida de la cola sin internet (#288): las mismas reglas, con la transacción de afuera
    leerDescuento,
    huellaDeDescuento: huellaDe,
    crearDescuento,
    quitarDescuentoDeOrden
};
