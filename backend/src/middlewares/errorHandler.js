const logger = require('../config/logger');
const { detalleError } = require('../utils/detalleError');
const httpCodes = require('../utils/httpCodes');

// Índices únicos que son reglas de negocio: violarlos es un conflicto (409) con un mensaje claro,
// no un dato mal escrito (400). El nombre es el del índice en la base.
const REGLAS_UNICAS = {
    // RN-10, #30: una llegada por empleado y día (las anuladas no cuentan)
    asistencia_una_llegada_por_dia: 'El empleado ya registró su llegada hoy.',
    // RF-22, #34: un solo día abierto a la vez y una jornada por fecha
    jornada_una_abierta: 'Ya hay un día abierto.',
    jornada_un_dia_por_fecha: 'El día de hoy ya se abrió. Para corregir un día cerrado, el administrador lo reabre.',
    // #164: un número de teléfono = un cliente vigente
    cliente_telefono_unico: 'Ya existe un cliente con ese teléfono.',
    // #274: las reglas de #56, #64 y #48, en la base
    categoria_nombre_unico: 'Ya existe una categoría del mismo tipo con ese nombre.',
    cliente_ci_unico: 'Ya existe un cliente con ese CI.',
    mesa_numero_por_piso: 'Ya existe una mesa con ese número en ese piso.',
    // #275: un solo horario vigente por empleado y día. guardarAgenda no llega a chocar (bloquea al
    // empleado); esto es para lo que escriba horarios por otro lado.
    horario_un_vigente_por_dia: 'El empleado ya tiene un horario para ese día. Vuelve a cargar la agenda.'
};

// #588: lo que PostgreSQL rechaza porque el dato está mal escrito en el pedido (un id "abc", un número que no
// cabe, una fecha imposible). Otros códigos siguen siendo un fallo del servidor (500).
const SQLSTATE_DATO_INVALIDO = new Set(['22P02', '22003', '22007', '22008']);

// Lo que rechaza el lector del cuerpo (express.json y urlencoded) llega en inglés; se reconoce por su `type`
const CUERPO_GRANDE = 'El contenido enviado es demasiado grande.';
const CODIFICACION_NO_ADMITIDA = 'La codificación del contenido no está admitida.';
const ERRORES_DEL_CUERPO = {
    'entity.parse.failed': 'El cuerpo de la petición no es un JSON válido.',
    'entity.too.large': CUERPO_GRANDE,
    'parameters.too.many': CUERPO_GRANDE,
    'charset.unsupported': CODIFICACION_NO_ADMITIDA,
    'encoding.unsupported': CODIFICACION_NO_ADMITIDA
};

function notFoundHandler(req, res, next) {
    const error = new Error(`Ruta no encontrada - ${req.originalUrl}`);
    error.status = httpCodes.NOT_FOUND.code;
    next(error);
}

// Al salir del router, Express ya restauró baseUrl. Solo los prefijos de montaje
// son estáticos. Sustituimos todos los segmentos de la ruta por su patrón.
function rutaDelRegistro(req) {
    const patron = req.route?.path;
    if (typeof patron !== 'string') return;
    const segmentos = req.originalUrl.split('?')[0].split('/').filter(Boolean);
    const cantidad = patron.split('/').filter(Boolean).length;
    const base = segmentos.slice(0, segmentos.length - cantidad).join('/');
    return '/' + [base, patron.slice(1)].filter(Boolean).join('/');
}

// Solo metadatos: ni la URL pedida, ni el cuerpo, ni el texto que devuelve la base (RNF-06)
function datosDelRegistro(err, req, status) {
    return {
        metodo: req.method,
        ruta: rutaDelRegistro(req),
        status,
        empleadoId: req.empleado?.id,
        rol: req.empleado?.rol,
        error: detalleError(err)
    };
}

function errorHandler(err, req, res, next) {
    let statusCode = err.status || httpCodes.INTERNAL_SERVER_ERROR.code;

    let errorMessage =
        statusCode === httpCodes.INTERNAL_SERVER_ERROR.code
            ? httpCodes.INTERNAL_SERVER_ERROR.message
            : ERRORES_DEL_CUERPO[err.type] || err.message || httpCodes.INTERNAL_SERVER_ERROR.message;

    const reglaUnica = err.name === 'SequelizeUniqueConstraintError' && REGLAS_UNICAS[err.parent?.constraint];

    if (reglaUnica) {
        statusCode = httpCodes.CONFLICT.code;
        errorMessage = reglaUnica;
    } else if (err.name === 'SequelizeValidationError' || err.name === 'SequelizeUniqueConstraintError') {
        statusCode = httpCodes.BAD_REQUEST.code;
        errorMessage = err.errors?.map((e) => e.message).join('; ') || 'Error de validación de datos.';
    } else if (err.name === 'SequelizeDatabaseError' && SQLSTATE_DATO_INVALIDO.has(err.parent?.code)) {
        statusCode = httpCodes.BAD_REQUEST.code;
        errorMessage = 'Algún dato tiene un formato o un valor no válido.';
        // No es un error del servidor, pero si alguna vez lo fuera (un cálculo propio que se sale de rango)
        // tiene que quedar rastro
        logger.warn(datosDelRegistro(err, req, statusCode), 'Dato rechazado por la base');
    } else if (err.name === 'SequelizeDatabaseError') {
        statusCode = httpCodes.INTERNAL_SERVER_ERROR.code;
        errorMessage = 'Error en la base de datos.';
    }

    if (statusCode >= 500 && statusCode < 600) {
        logger.error(datosDelRegistro(err, req, statusCode), 'Error del servidor');
    }

    // Cabeceras que el error pide (Retry-After del 429 de los intentos de login, #174)
    if (err.headers) res.set(err.headers);

    res.status(statusCode).json({
        success: false,
        status: statusCode,
        message: errorMessage,
        // Datos que acompañan a un error de negocio para la pantalla (códigos como DIA_CERRADO o
        // DESCUENTO_SUPERA_TOTAL, listas, montos): error.datos (#34, #39)
        ...(err.datos || {}),
        stack: process.env.NODE_ENV === 'development' ? err.stack : undefined
    });
}

module.exports = {
    notFoundHandler,
    errorHandler
};
