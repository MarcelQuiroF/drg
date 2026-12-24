const AppError = require('../utils/AppError');
const { verifyToken } = require('../utils/jwt');
const httpCodes = require('../utils/httpCodes');
const { empleadoDeLaSesion } = require('../services/authService');

// 401 = "no sé quién eres" (sin token, token inválido o vencido): el cliente tiene que volver a
// iniciar sesión. 403 = "sé quién eres, pero no tienes permiso" (requierePermiso, permisoMiddleware.js). Antes un token
// inválido o vencido respondía 403 y el frontend no volvía al login (#26).
// La cabecera WWW-Authenticate es la que pide el estándar de los tokens Bearer (RFC 6750).
function noAutenticado(next, mensaje, errorBearer) {
    const desafio = errorBearer ? `Bearer error="${errorBearer}"` : 'Bearer';
    return next(new AppError(httpCodes.UNAUTHORIZED.code, mensaje, undefined, { 'WWW-Authenticate': desafio }));
}

async function authenticate(req, res, next) {
    try {
        const authHeader = req.headers.authorization;

        if (!authHeader || !authHeader.startsWith('Bearer ')) {
            return noAutenticado(next, 'Acceso denegado. Se requiere un token de autenticación (Bearer).');
        }

        const token = authHeader.split(' ')[1];
        const { payload, vencido } = verifyToken(token);

        if (!payload) {
            const mensaje = vencido
                ? 'La sesión venció. Vuelva a iniciar sesión.'
                : 'Token inválido. Vuelva a iniciar sesión.';
            return noAutenticado(next, mensaje, 'invalid_token');
        }

        // El token solo identifica al empleado: si sigue activo y su rol se leen de la base (#60,
        // ADR-008). Antes se usaba el rol del token, y un empleado desactivado o con otro rol seguía
        // operando hasta que el token vencía (8 h).
        const { empleado, cerrada } = await empleadoDeLaSesion(payload);
        if (cerrada) {
            return noAutenticado(
                next,
                'La sesión se cerró o la contraseña cambió. Vuelva a iniciar sesión.',
                'invalid_token'
            );
        }
        if (!empleado) {
            return noAutenticado(
                next,
                'La sesión ya no es válida: el usuario fue desactivado o ya no existe. Hable con el administrador.',
                'invalid_token'
            );
        }

        req.empleado = empleado;
        // La sesión misma, para lo que tiene que terminar con ella (los avisos en el celular, #386)
        req.sesion = { id: payload.sesion, venceEn: new Date(payload.exp * 1000) };

        next();
    } catch (error) {
        next(error);
    }
}

module.exports = {
    authenticate
};
