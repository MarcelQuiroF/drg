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

module.exports = {
    login
};
