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

function notFoundHandler(req, res, next) {
    const error = new Error(`Ruta no encontrada - ${req.originalUrl}`);
    error.status = httpCodes.NOT_FOUND.code;
    next(error);
}

function errorHandler(err, req, res, next) {
    let statusCode = err.status || httpCodes.INTERNAL_SERVER_ERROR.code;

    let errorMessage = err.message || httpCodes.INTERNAL_SERVER_ERROR.message;

    const reglaUnica = err.name === 'SequelizeUniqueConstraintError' && REGLAS_UNICAS[err.parent?.constraint];

    if (reglaUnica) {
        statusCode = httpCodes.CONFLICT.code;
        errorMessage = reglaUnica;
    } else if (err.name === 'SequelizeValidationError' || err.name === 'SequelizeUniqueConstraintError') {
        statusCode = httpCodes.BAD_REQUEST.code;
        errorMessage = err.errors?.map((e) => e.message).join('; ') || 'Error de validación de datos.';
    } else if (err.name === 'SequelizeDatabaseError') {
        statusCode = httpCodes.INTERNAL_SERVER_ERROR.code;
        errorMessage = 'Error en la base de datos.';
    } else if (err.message === 'El Piso especificado no existe.') {
        statusCode = httpCodes.BAD_REQUEST.code;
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
