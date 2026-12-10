const { Empleado } = require('../models');
const { permisosDe } = require('../config/permisos');
const { comparePassword } = require('../utils/bcrypt');
const { generateToken } = require('../utils/jwt');
const limite = require('../utils/limiteDeCredenciales');

// `ip` es req.ip. Con los intentos fallidos agotados lanza un 429 (#174): va fuera del try para que
// no se convierta en un 500.
async function login(ci, contrasenia, ip) {
    limite.exigirCupo(ip, ci);
    try {
        console.log('--- Login Attempt ---');
        console.log('Searching for CI:', ci);

        const empleado = await Empleado.findOne({
            where: { ci: ci }
        });

        if (!empleado) {
            console.log('Empleado no encontrado');
            limite.registrarFallo(ip, ci);
            return null;
        }

        console.log('Found Employee:', empleado.nombre);
        console.log('Is active?:', empleado.activo);

        const isPasswordValid = await comparePassword(contrasenia, empleado.contrasenia);

        if (!isPasswordValid) {
            limite.registrarFallo(ip, ci);
            return null;
        }

        if (!empleado.activo) {
            console.log('Empleado inactivo');
            limite.registrarFallo(ip, ci);
            return null;
        }

        limite.registrarExito(ip, ci);

        const tokenPayload = {
            id: empleado.id,
            rol: empleado.rol,
            nombre: empleado.nombre
        };

        const token = generateToken(tokenPayload);

        const empleadoSeguro = empleado.toJSON();
        delete empleadoSeguro.contrasenia;
        delete empleadoSeguro.deletedAt;

        return {
            token,
            empleado: empleadoSeguro,
            // Para que la interfaz sepa qué mostrar; el servidor igual revisa cada ruta (ADR-008)
            permisos: permisosDe(empleado.rol)
        };
    } catch (error) {
        console.error('Error in login service:', error);
        throw new Error('Internal server error during login.');
    }
}

// El empleado de una sesión, leído de la base en cada petición autenticada (#60, ADR-008). El token
// solo dice QUIÉN es (su id); si sigue activo y qué rol tiene lo dice la base, así una
// desactivación, un borrado o un cambio de rol se aplican desde la siguiente petición.
// Devuelve null si el empleado ya no existe (también si se borró: el modelo es paranoid) o si está
// inactivo.
//
// Es una consulta por clave primaria, de las más baratas que hay. Por eso no lleva caché: una caché
// volvería a abrir la ventana en la que un empleado desactivado sigue operando. Si algún día los
// permisos pasan a la base (#87), la caché corta del ADR-008 sería para el mapa rol → permisos.
//
// #191 (cierre de sesión real) puede agregar aquí la comparación de la versión de sesión del token
// con la de la base, sin tocar las rutas.
async function empleadoDeLaSesion(payload) {
    const id = Number(payload?.id);
    if (!Number.isInteger(id) || id <= 0) return null;

    const empleado = await Empleado.findByPk(id, { attributes: ['id', 'nombre', 'ci', 'rol', 'activo'] });
    if (!empleado || !empleado.activo) return null;

    return { id: empleado.id, nombre: empleado.nombre, ci: empleado.ci, rol: empleado.rol };
}

module.exports = {
    login,
    empleadoDeLaSesion
};
