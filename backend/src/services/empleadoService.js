const { Empleado, Horario, Asistencia, sequelize } = require('../models');
const { DIAS_SEMANA, normalizarDia, segundosDelDia } = require('../utils/atraso');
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

async function buscarHorarioVigente(empleado_id, id) {
    return Horario.scope('vigentes').findOne({ where: { id, empleado_id } });
}

async function listar() {
    return await Empleado.findAll({
        attributes: { exclude: ['contrasenia'] },
        include: [{ model: Horario.scope('vigentes'), required: false }],
        order: [['nombre', 'ASC']]
    });
}

function validarHorarios(horarios) {
    if (!Array.isArray(horarios)) throw errorConEstado(400, 'Horarios debe ser una lista.');
    const dias = new Set();
    const horaValida = (hora) => typeof hora === 'string' && /^(?:[01]\d|2[0-3]):[0-5]\d(?::[0-5]\d)?$/.test(hora);
    return horarios.map((h) => {
        const dia = normalizarDia(h?.dia);
        if (!DIAS_SEMANA.includes(dia) || dias.has(dia)) throw errorConEstado(400, 'Día inválido o repetido.');
        dias.add(dia);
        const { hora_entrada, hora_salida } = h;
        if (!horaValida(hora_entrada) || !horaValida(hora_salida)) {
            throw errorConEstado(400, 'Indique entrada y salida en formato HH:MM o HH:MM:SS.');
        }
        if (segundosDelDia(hora_salida) <= segundosDelDia(hora_entrada)) {
            throw errorConEstado(400, 'La salida debe ser posterior a la entrada.');
        }
        return { dia, hora_entrada, hora_salida };
    });
}

async function guardarAgenda(empleado_id, horarios, t) {
    const agenda = validarHorarios(horarios);
    const anteriores = await Horario.findAll({
        where: { empleado_id },
        order: [['id', 'ASC']],
        lock: t.LOCK.UPDATE,
        transaction: t
    });
    const vigentes = new Map();
    for (const horario of anteriores) {
        if (agenda.some((h) => h.dia === horario.dia)) vigentes.set(horario.dia, horario);
        else await horario.destroy({ transaction: t });
    }
    for (const h of agenda) {
        const actual = vigentes.get(h.dia);
        if (actual) {
            if (
                actual.hora_salida &&
                segundosDelDia(actual.hora_entrada) === segundosDelDia(h.hora_entrada) &&
                segundosDelDia(actual.hora_salida) === segundosDelDia(h.hora_salida)
            )
                continue;
            // Los reportes calculan el atraso con la entrada original, incluso tras editar la agenda.
            const usada = await Asistencia.findOne({
                where: { horario_id: actual.id },
                attributes: ['id'],
                paranoid: false,
                transaction: t
            });
            if (!usada) await actual.destroy({ transaction: t });
        }
        await Horario.create({ ...h, empleado_id }, { transaction: t });
    }
}

async function crearEmpleado(datos) {
    const { nombre, ci, telefono, correo, contrasenia, rol, direccion } = datos;

    if (!nombre || !ci || !contrasenia || !rol) {
        throw errorConEstado(400, 'Faltan datos obligatorios (nombre, ci, contraseña, rol).');
    }
    validarRol(rol);

    return sequelize.transaction(async (t) => {
        const nuevoEmpleado = await Empleado.create(
            {
                nombre,
                ci: limpiarCi(ci),
                telefono: limpiarTelefono(telefono),
                correo: limpiarCorreo(correo),
                contrasenia,
                rol,
                direccion,
                activo: true
            },
            { transaction: t }
        ).catch(manejarErrorDeEscritura);
        if (datos.horarios !== undefined) await guardarAgenda(nuevoEmpleado.id, datos.horarios, t);
        return sinContrasenia(nuevoEmpleado);
    });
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

        if (horarios !== undefined) await empleado.reload({ lock: t.LOCK.UPDATE, transaction: t });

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

        if (horarios !== undefined) await guardarAgenda(empleado.id, horarios, t);
        return empleado;
    });
}

module.exports = {
    ROLES,
    buscarHorarioVigente,
    listar,
    crearEmpleado,
    actualizarEmpleado
};
