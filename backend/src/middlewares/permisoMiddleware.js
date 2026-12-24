'use strict';

const AppError = require('../utils/AppError');
const httpCodes = require('../utils/httpCodes');
const { origenDe } = require('../utils/dispositivo');
const { registrarAcceso } = require('../utils/registroDeAccesos');
const { existePermiso, empleadoTienePermiso, permiteElAlcance } = require('../config/permisos');

// Exige un permiso por acción (ADR-008). Va después de `authenticate`, que deja en req.empleado el
// rol (leído de la base) y el alcance de la sesión (leído del token). Pasa quien tiene el permiso por
// su rol o por su excepción (el ADMIN siempre, RN-17; ADR-017) Y en el alcance de su sesión (#200). La sesión de la web no tiene
// alcance; la de la PWA del personal tiene `pedidos`, que deja afuera cobrar y abrir el día aunque
// el rol pueda hacerlo en la caja.
//
//   router.post('/:id/finalizar', requierePermiso('ordenes.cobrar'), ordenController.finalizar);
function requierePermiso(permiso) {
    // Un permiso mal escrito detiene el arranque en lugar de responder 403 para siempre
    if (!existePermiso(permiso)) throw new Error(`requierePermiso: el permiso "${permiso}" no está en el catálogo.`);

    const middleware = (req, res, next) => {
        if (!req.empleado) {
            return next(new AppError(httpCodes.UNAUTHORIZED.code, 'No autenticado.'));
        }
        const denegado = (motivo) =>
            registrarAcceso('permiso', 'denegado', { ...origenDe(req), empleadoId: req.empleado.id, permiso, motivo });
        if (!empleadoTienePermiso(req.empleado, permiso)) {
            denegado('rol');
            return next(
                new AppError(httpCodes.FORBIDDEN.code, `No tienes permiso para esta acción (${permiso}).`, { permiso })
            );
        }
        // Va después del rol: a la cocina que pide cobrar le falta el permiso, no la aplicación
        if (!permiteElAlcance(req.empleado.alcance, permiso)) {
            denegado('aplicacion');
            return next(
                new AppError(httpCodes.FORBIDDEN.code, 'Esto se hace en la caja.', {
                    codigo: 'FUERA_DE_LA_APLICACION',
                    permiso
                })
            );
        }
        next();
    };
    // Se deja a la vista para que las pruebas comparen cada ruta con docs/03_diseno/permisos.md
    middleware.permiso = permiso;
    return middleware;
}

module.exports = { requierePermiso };
