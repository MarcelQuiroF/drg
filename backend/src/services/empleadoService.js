const { Empleado, Horario, sequelize } = require('../models');
const { normalizarTelefono, esTelefonoValido } = require('../utils/telefono');

// Roles del sistema (ADR-008). COCINA y CAFETERIA (#200) solo ven y preparan comandas desde la PWA
// del personal. El rol es texto en la base, sin CHECK: agregar uno no necesita migración.
const ROLES = ['ADMIN', 'CAJERO', 'MESERO', 'COCINA', 'CAFETERIA'];

function errorConEstado(status, mensaje) {
    const error = new Error(mensaje);
    error.status = status;
    return error;
}

// Sequelize solo identifica el campo duplicado si el detalle de PostgreSQL está en inglés.
function manejarErrorDeEscritura(error) {
    if (error.parent?.code === '23505' && error.parent.constraint === 'empleado_ci_key') {
        throw errorConEstado(400, Empleado.getAttributes().ci.unique.msg);
    }
    throw error;
}

function validarRol(rol) {
    if (!ROLES.includes(rol)) {
        throw errorConEstado(400, `Rol inválido: "${rol ?? ''}". Los roles del sistema son ${ROLES.join(', ')}.`);
    }
}

// CI, teléfono y correo (#60). El CI único lo garantiza la base (empleado_ci_key) y el modelo
// responde 400 con su mensaje; aquí se le quitan los espacios de los bordes para que "1234567LP " no
// pase como un CI distinto.
function limpiarCi(ci) {
    const texto = String(ci).trim();
    if (texto === '') throw errorConEstado(400, 'El CI es obligatorio.');
    return texto;
}

// El teléfono se guarda normalizado, con la misma regla que el de los clientes (utils/telefono.js):
// solo dígitos, sin el prefijo 591, de 7 a 15 dígitos. Vacío = sin teléfono.
function limpiarTelefono(telefono) {
    const normalizado = normalizarTelefono(telefono);
    if (normalizado === null) return null;
    if (!esTelefonoValido(normalizado)) {
        throw errorConEstado(
            400,
            'El teléfono tiene que tener de 7 a 15 dígitos (se aceptan espacios, guiones y +591).'
        );
    }
    return normalizado;
}

// El formato lo revisa el modelo (isEmail); aquí solo se trata el texto vacío como "sin correo"
function limpiarCorreo(correo) {
    if (correo === null || correo === undefined) return null;
    const texto = String(correo).trim();
    return texto === '' ? null : texto;
}

function sinContrasenia(empleado) {
    const datos = empleado.toJSON();
    delete datos.contrasenia;
    delete datos.deletedAt;
    return datos;
}

async function listar() {
    return await Empleado.findAll({
        attributes: { exclude: ['contrasenia'] },
        include: [{ model: Horario }],
        order: [['nombre', 'ASC']]
    });
}

async function crearEmpleado(datos) {
    const { nombre, ci, telefono, correo, contrasenia, rol, direccion } = datos;

    if (!nombre || !ci || !contrasenia || !rol) {
        throw errorConEstado(400, 'Faltan datos obligatorios (nombre, ci, contraseña, rol).');
    }
    validarRol(rol);

    const nuevoEmpleado = await Empleado.create({
        nombre,
        ci: limpiarCi(ci),
        telefono: limpiarTelefono(telefono),
        correo: limpiarCorreo(correo),
        contrasenia,
        rol,
        direccion,
        activo: true
    }).catch(manejarErrorDeEscritura);

    return sinContrasenia(nuevoEmpleado);
}

// El sistema no puede quedarse sin un ADMIN activo: es el único que crea empleados y cambia
// contraseñas (#109). Se bloquean las filas de todos los ADMIN activos (SELECT … FOR UPDATE),
// siempre en el mismo orden (por id) para no provocar un deadlock: si dos administradores se
// quitan el rol al mismo tiempo, el segundo espera al primero y ve el resultado ya guardado.
async function verificarQueQuedaUnAdmin(empleado, cambios, t) {
    const dejaDeSerAdmin = cambios.rol !== undefined && cambios.rol !== 'ADMIN';
    const quedaInactivo = cambios.activo === false;
    if (empleado.rol !== 'ADMIN' || !empleado.activo || (!dejaDeSerAdmin && !quedaInactivo)) return;

    const adminsActivos = await Empleado.findAll({
        where: { rol: 'ADMIN', activo: true },
        attributes: ['id'],
        order: [['id', 'ASC']],
        lock: t.LOCK.UPDATE,
        transaction: t
    });
    const sigueSiendoAdmin = adminsActivos.some((admin) => admin.id === empleado.id);
    const hayOtro = adminsActivos.some((admin) => admin.id !== empleado.id);
    if (sigueSiendoAdmin && !hayOtro) {
        throw errorConEstado(
            409,
            'No se puede quitar el rol ADMIN ni desactivar al último administrador activo. Primero hay que dar el rol ADMIN a otro empleado.'
        );
    }
}

async function actualizarEmpleado(id, datos) {
    const { nombre, ci, telefono, correo, contrasenia, rol, activo, horarios } = datos;

    if (rol !== undefined) validarRol(rol);
    if (activo !== undefined && typeof activo !== 'boolean') {
        throw errorConEstado(400, '"activo" tiene que ser true o false.');
    }

    return await sequelize.transaction(async (t) => {
        const empleado = await Empleado.findByPk(id, { transaction: t });
        if (!empleado) return null;

        await verificarQueQuedaUnAdmin(empleado, { rol, activo }, t);

        // Solo se cambia lo que viene en el cuerpo
        if (nombre !== undefined) empleado.nombre = nombre;
        if (ci !== undefined) empleado.ci = limpiarCi(ci);
        // El formulario manda siempre el teléfono guardado: si no cambió, no se revisa, para que un
        // número viejo con otro formato no impida editar lo demás (por ejemplo, desactivar)
        if (telefono !== undefined && telefono !== empleado.telefono) empleado.telefono = limpiarTelefono(telefono);
        if (correo !== undefined) empleado.correo = limpiarCorreo(correo);
        if (rol !== undefined) empleado.rol = rol;
        if (activo !== undefined) empleado.activo = activo;

        // Una contraseña vacía no cambia la actual
        if (contrasenia && contrasenia.trim() !== '') {
            empleado.contrasenia = contrasenia;
        }

        await empleado.save({ transaction: t }).catch(manejarErrorDeEscritura);

        // Agenda de horarios, si se envió (el borrado de los anteriores se revisa en #61)
        if (horarios && Array.isArray(horarios)) {
            await Horario.destroy({ where: { empleado_id: id }, transaction: t });

            if (horarios.length > 0) {
                const nuevosHorarios = horarios.map((h) => ({
                    dia: h.dia,
                    hora_entrada: h.hora_entrada,
                    empleado_id: id
                }));
                await Horario.bulkCreate(nuevosHorarios, { transaction: t });
            }
        }

        return empleado;
    });
}

module.exports = {
    ROLES,
    listar,
    crearEmpleado,
    actualizarEmpleado
};
