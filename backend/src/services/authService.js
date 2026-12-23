const { randomUUID } = require('crypto');
const { Empleado } = require('../models');
const { permisosDelEmpleado, existeAlcance } = require('../config/permisos');
const { comparePassword } = require('../utils/bcrypt');
const { generateToken } = require('../utils/jwt');
const limite = require('../utils/limiteDeCredenciales');
const { errorConEstado } = require('../utils/orderUtils');
const { registrarAcceso } = require('../utils/registroDeAccesos');

// Cada aplicación tiene su identificador de sesión en la fila del empleado (#191): cerrar la de la caja no
// cierra la del celular. Un alcance nuevo en config/permisos.js necesita su columna aquí.
const COLUMNA_DE_SESION = { web: 'sesion_web', pedidos: 'sesion_pedidos' };
const columnaDeSesion = (alcance) => COLUMNA_DE_SESION[alcance ?? 'web'];

// La aplicación que pide la sesión (#200): sin `aplicacion` es la web, sin alcance; `pedidos` es la
// PWA del personal. Cualquier otro valor es un 400, antes de mirar las credenciales: un error de
// escritura en el cliente no tiene que gastar intentos de login ni terminar en una sesión completa.
function alcanceDeLaAplicacion(aplicacion) {
    if (aplicacion === undefined || aplicacion === null) return null;
    if (typeof aplicacion === 'string' && existeAlcance(aplicacion)) return aplicacion;
    throw errorConEstado(400, 'Aplicación desconocida. Sin "aplicacion" se inicia la sesión de la web.');
}

// `origen` sale de `origenDe(req)`. Con los intentos fallidos agotados lanza un 429 (#174): va fuera del try para que
// no se convierta en un 500. `aplicacion` ya pasó por alcanceDeLaAplicacion (null o un alcance).
async function login(ci, contrasenia, origen, alcance = null) {
    limite.exigirCupo(origen, ci, 'login');
    const aplicacion = alcance ?? 'web';
    // Para el empleado los tres motivos son el mismo 401; el registro de accesos (#192) sí los distingue
    const rechazar = (motivo, empleadoId) => {
        limite.registrarFallo(origen, ci);
        registrarAcceso('login', 'fallido', { ...origen, ci, aplicacion, motivo, empleadoId });
        return null;
    };
    try {
        const empleado = await Empleado.findOne({
            where: { ci: ci }
        });

        if (!empleado) return rechazar('ci_desconocida');

        const isPasswordValid = await comparePassword(contrasenia, empleado.contrasenia);

        if (!isPasswordValid) return rechazar('contrasenia', empleado.id);
        if (!empleado.activo) return rechazar('inactivo', empleado.id);

        limite.registrarExito(origen, ci);
        registrarAcceso('login', 'correcto', { ...origen, aplicacion, empleadoId: empleado.id });

        const tokenPayload = {
            id: empleado.id,
            rol: empleado.rol,
            nombre: empleado.nombre,
            // #191: si ya no coincide con el de la base, la sesión está cerrada
            sesion: empleado[columnaDeSesion(alcance)],
            // #200: solo la sesión de la PWA lo lleva. Va firmado dentro del token, así que el cliente
            // no lo puede cambiar sin invalidarlo
            ...(alcance ? { alcance } : {})
        };

        const token = generateToken(tokenPayload);

        const empleadoSeguro = empleado.toJSON();
        delete empleadoSeguro.contrasenia;
        delete empleadoSeguro.deletedAt;
        delete empleadoSeguro.sesion_web;
        delete empleadoSeguro.sesion_pedidos;

        return {
            token,
            empleado: empleadoSeguro,
            alcance,
            // Para que la interfaz sepa qué mostrar; el servidor igual revisa cada ruta (ADR-008).
            // Con alcance, ya recortados (#200)
            permisos: permisosDelEmpleado(empleado, alcance)
        };
    } catch (error) {
        // Solo la traza: el objeto de un error de Sequelize trae la consulta, con la CI adentro
        console.error('Error en el inicio de sesión:', error.stack);
        throw new Error('Internal server error during login.');
    }
}

// El empleado de una sesión, leído de la base en cada petición autenticada (#60, ADR-008). El token
// solo dice QUIÉN es (su id); si sigue activo y qué rol tiene lo dice la base, así una
// desactivación, un borrado o un cambio de rol se aplican desde la siguiente petición.
// Devuelve { empleado, cerrada }. `empleado` es null si la sesión no vale: porque ya no existe (también
// si se borró: el modelo es paranoid) o está inactivo, o, con `cerrada: true`, porque la sesión se cerró
// (con "Salir" o al cambiar la contraseña, #191) y basta con volver a entrar.
//
// Es una consulta por clave primaria, de las más baratas que hay. Por eso no lleva caché: una caché
// volvería a abrir la ventana en la que un empleado desactivado sigue operando. Si algún día los
// permisos pasan a la base (#87), la caché corta del ADR-008 sería para el mapa rol → permisos.
//
// El alcance (#200) sí sale del token, porque no es un dato del empleado sino de la sesión: la misma
// persona puede tener abierta la web y la PWA. Un token con un alcance que este servidor no conoce
// no sirve (401): mejor que tratarlo como una sesión de la web con todos los permisos.
async function empleadoDeLaSesion(payload) {
    const noVale = { empleado: null, cerrada: false };
    const id = Number(payload?.id);
    if (!Number.isInteger(id) || id <= 0) return noVale;

    const alcance = payload.alcance ?? null;
    if (alcance !== null && (typeof alcance !== 'string' || !existeAlcance(alcance))) return noVale;

    const columna = columnaDeSesion(alcance);
    const empleado = await Empleado.findByPk(id, {
        attributes: ['id', 'nombre', 'ci', 'rol', 'activo', 'autoriza_asistencias', columna]
    });
    if (!empleado || !empleado.activo) return noVale;
    // También los tokens emitidos antes de #191, que no llevan `sesion`
    if (payload.sesion !== empleado[columna]) return { empleado: null, cerrada: true };

    const { nombre, ci, rol, autoriza_asistencias } = empleado;
    return { empleado: { id: empleado.id, nombre, ci, rol, autoriza_asistencias, alcance }, cerrada: false };
}

// "Salir" (#191): cierra las sesiones de ese empleado en esa aplicación. Es un solo UPDATE, sin leer
// antes, así que no necesita bloquear la fila. `silent`: salir no es una edición del empleado (updatedAt).
async function cerrarSesion({ id, alcance }) {
    await Empleado.update({ [columnaDeSesion(alcance)]: randomUUID() }, { where: { id }, silent: true });
}

module.exports = {
    alcanceDeLaAplicacion,
    login,
    empleadoDeLaSesion,
    cerrarSesion,
    COLUMNA_DE_SESION
};
