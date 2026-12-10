const { Empleado } = require('../models');
const { permisosDe, existeAlcance } = require('../config/permisos');
const { comparePassword } = require('../utils/bcrypt');
const { generateToken } = require('../utils/jwt');
const limite = require('../utils/limiteDeCredenciales');
const { errorConEstado } = require('../utils/orderUtils');

// La aplicación que pide la sesión (#200): sin `aplicacion` es la web, sin alcance; `pedidos` es la
// PWA del personal. Cualquier otro valor es un 400, antes de mirar las credenciales: un error de
// escritura en el cliente no tiene que gastar intentos de login ni terminar en una sesión completa.
function alcanceDeLaAplicacion(aplicacion) {
    if (aplicacion === undefined || aplicacion === null) return null;
    if (typeof aplicacion === 'string' && existeAlcance(aplicacion)) return aplicacion;
    throw errorConEstado(400, 'Aplicación desconocida. Sin "aplicacion" se inicia la sesión de la web.');
}

// `ip` es req.ip. Con los intentos fallidos agotados lanza un 429 (#174): va fuera del try para que
// no se convierta en un 500. `aplicacion` ya pasó por alcanceDeLaAplicacion (null o un alcance).
async function login(ci, contrasenia, ip, alcance = null) {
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
            nombre: empleado.nombre,
            // #200: solo la sesión de la PWA lo lleva. Va firmado dentro del token, así que el cliente
            // no lo puede cambiar sin invalidarlo
            ...(alcance ? { alcance } : {})
        };

        const token = generateToken(tokenPayload);

        const empleadoSeguro = empleado.toJSON();
        delete empleadoSeguro.contrasenia;
        delete empleadoSeguro.deletedAt;

        return {
            token,
            empleado: empleadoSeguro,
            alcance,
            // Para que la interfaz sepa qué mostrar; el servidor igual revisa cada ruta (ADR-008).
            // Con alcance, ya recortados (#200)
            permisos: permisosDe(empleado.rol, alcance)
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
//
// El alcance (#200) sí sale del token, porque no es un dato del empleado sino de la sesión: la misma
// persona puede tener abierta la web y la PWA. Un token con un alcance que este servidor no conoce
// no sirve (null → 401): mejor que tratarlo como una sesión de la web con todos los permisos.
async function empleadoDeLaSesion(payload) {
    const id = Number(payload?.id);
    if (!Number.isInteger(id) || id <= 0) return null;

    const alcance = payload.alcance ?? null;
    if (alcance !== null && (typeof alcance !== 'string' || !existeAlcance(alcance))) return null;

    const empleado = await Empleado.findByPk(id, { attributes: ['id', 'nombre', 'ci', 'rol', 'activo'] });
    if (!empleado || !empleado.activo) return null;

    return { id: empleado.id, nombre: empleado.nombre, ci: empleado.ci, rol: empleado.rol, alcance };
}

module.exports = {
    alcanceDeLaAplicacion,
    login,
    empleadoDeLaSesion
};
