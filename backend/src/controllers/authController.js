const authService = require('../services/authService');
const { exigirFormatoDeCredenciales } = require('../utils/credenciales');
const httpCodes = require('../utils/httpCodes');
const { origenDe, recordarDispositivo } = require('../utils/dispositivo');

async function loginHandler(req, res, next) {
    const { ci, contrasenia, aplicacion } = req.body || {}; // sin cuerpo JSON también es un 400

    if (!ci || !contrasenia) {
        return res.status(httpCodes.BAD_REQUEST.code).json({
            message: 'CI y contraseña son requeridos.'
        });
    }

    try {
        exigirFormatoDeCredenciales(ci, contrasenia);
        // #200: `aplicacion: 'pedidos'` pide la sesión de la PWA del personal (sin cobrar ni abrir el día)
        const alcance = authService.alcanceDeLaAplicacion(aplicacion);
        const result = await authService.login(ci, contrasenia, origenDe(req), alcance);

        if (!result) {
            return res.status(httpCodes.UNAUTHORIZED.code).json({
                message: 'CI o contraseña incorrectos, o usuario inactivo.'
            });
        }

        recordarDispositivo(req, res); // desde ahora sus fallos no se cuentan con los del resto del local (#303)
        return res.status(httpCodes.OK.code).json({
            message: 'Login exitoso',
            token: result.token,
            empleado: result.empleado,
            alcance: result.alcance,
            permisos: result.permisos
        });
    } catch (error) {
        next(error);
    }
}

async function logoutHandler(req, res, next) {
    try {
        await authService.cerrarSesion(req.empleado);
        return res.status(httpCodes.OK.code).json({ message: 'Sesión cerrada.' });
    } catch (error) {
        next(error);
    }
}

module.exports = {
    loginHandler,
    logoutHandler
};
