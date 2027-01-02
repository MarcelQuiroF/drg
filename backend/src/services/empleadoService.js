const AppError = require('../utils/AppError');
const { Empleado, Horario, sequelize } = require('../models');
const { DIAS_SEMANA, normalizarDia, segundosDelDia } = require('../utils/atraso');
const { normalizarTelefono, esTelefonoValido } = require('../utils/telefono');
const { normalizarCi } = require('../utils/ci');
const { problemaDeContrasenia } = require('../utils/contrasenia');

// Roles del sistema (ADR-008). COCINA y CAFETERIA (#200) solo ven y preparan comandas desde la PWA
// del personal. El rol es texto en la base, sin CHECK: agregar uno no necesita migración.
const ROLES = ['ADMIN', 'CAJERO', 'MESERO', 'COCINA', 'CAFETERIA'];

function errorConEstado(status, mensaje) {
    return new AppError(status, mensaje);
}

// Sequelize no identifica el campo duplicado: el índice está sobre una expresión (#571) y, además, solo lee el
// detalle de PostgreSQL si está en inglés (#208).
function manejarErrorDeEscritura(error) {
    if (error.parent?.code === '23505' && error.parent.constraint === 'empleado_ci_unico') {
        throw errorConEstado(400, 'Esta Cédula de Identidad (CI) ya está registrada');
    }
    throw error;
}

function validarRol(rol) {
    if (!ROLES.includes(rol)) {
        throw errorConEstado(400, `Rol inválido: "${rol ?? ''}". Los roles del sistema son ${ROLES.join(', ')}.`);
    }
}

// CI, teléfono y correo (#60). El CI se guarda normalizado, con la misma regla que el de los clientes
// (utils/ci.js, #571): "1234567lp" y "1234567 LP" son la misma persona. Que sea único lo garantiza la base
// (empleado_ci_unico).
function limpiarCi(ci) {
    const normalizado = normalizarCi(ci);
    if (normalizado === null) throw errorConEstado(400, 'El CI es obligatorio.');
    return normalizado;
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

// La política está en utils/contrasenia.js (RF-73, #190). Va en el servicio y no en el modelo porque el
// hook del modelo ya recibe la contraseña para cifrarla, y las pruebas y el seed crean filas directas.
function validarContrasenia(contrasenia, ci) {
    const problema = problemaDeContrasenia(contrasenia, ci);
    if (problema) throw errorConEstado(400, problema);
}

// El formato lo revisa el modelo (isEmail); aquí solo se trata el texto vacío como "sin correo"
function limpiarCorreo(correo) {
    if (correo === null || correo === undefined) return null;
    const texto = String(correo).trim();
    return texto === '' ? null : texto;
}

// La excepción al permiso de autorizar asistencias (RF-43, ADR-017): null vuelve a lo que diga el rol
function validarAutoriza(valor) {
    if (valor !== undefined && valor !== null && typeof valor !== 'boolean') {
        throw errorConEstado(400, '"autoriza_asistencias" tiene que ser true, false o null.');
    }
}

function sinContrasenia(empleado) {
    const datos = empleado.toJSON();
    delete datos.contrasenia;
    delete datos.deletedAt;
    delete datos.sesion_web;
    delete datos.sesion_pedidos;
    return datos;
}

// Solo un horario vigente: el de un día que se cambió o se quitó está borrado (lógico) y ya no sirve
// para registrar una llegada (#275).
async function buscarHorarioVigente(empleado_id, id) {
    return Horario.findOne({ where: { id, empleado_id } });
}

async function listar() {
    return await Empleado.findAll({
        attributes: { exclude: ['contrasenia', 'sesion_web', 'sesion_pedidos'] },
        include: [{ model: Horario, required: false }],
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
            throw errorConEstado(400, 'Indica entrada y salida en formato HH:MM o HH:MM:SS.');
        }
        if (segundosDelDia(hora_salida) <= segundosDelDia(hora_entrada)) {
            throw errorConEstado(400, 'La salida debe ser posterior a la entrada.');
        }
        return { dia, hora_entrada, hora_salida };
    });
}

function mismasHoras(horario, h) {
    return (
        horario.hora_salida !== null &&
        segundosDelDia(horario.hora_entrada) === segundosDelDia(h.hora_entrada) &&
        segundosDelDia(horario.hora_salida) === segundosDelDia(h.hora_salida)
    );
}

// Reemplaza la agenda del empleado por la que llega. Cada día tiene un solo horario vigente (índice
// horario_un_vigente_por_dia, #275): si un día se quita o cambia de hora, su horario se borra de forma
// lógica y, si cambió, se crea otro. El borrado lógico conserva la fila: las asistencias que ya la
// usan siguen mostrando la hora de entrada con que se calculó su atraso (#61). Un día que no cambia
// conserva su horario (y su id).
//
// Quien llama tiene bloqueada la fila del empleado en `t` (o lo acaba de crear en `t`). Ese bloqueo
// es el que pone en fila dos ediciones a la vez de la misma agenda: la segunda espera y, al seguir,
// lee los horarios que dejó la primera. El índice no reemplaza al bloqueo: sin él, la segunda no vería
// los horarios recién creados por la primera e intentaría crear otro para el mismo día; el índice lo
// rechaza (409), pero el cambio se perdería. El índice es la red para lo que no pase por aquí.
async function guardarAgenda(empleado_id, horarios, t) {
    const agenda = new Map(validarHorarios(horarios).map((h) => [h.dia, h]));
    const vigentes = await Horario.findAll({ where: { empleado_id }, order: [['id', 'ASC']], transaction: t });
    for (const horario of vigentes) {
        const nuevo = agenda.get(horario.dia);
        if (nuevo && mismasHoras(horario, nuevo)) agenda.delete(horario.dia);
        else await horario.destroy({ transaction: t });
    }
    for (const h of agenda.values()) await Horario.create({ ...h, empleado_id }, { transaction: t });
}

function validarActivo(activo) {
    if (activo !== undefined && typeof activo !== 'boolean') {
        throw errorConEstado(400, '"activo" tiene que ser true o false.');
    }
}

async function crearEmpleado(datos) {
    const { nombre, ci, telefono, correo, contrasenia, rol, direccion, activo = true, autoriza_asistencias } = datos;

    if (!nombre || !ci || !contrasenia || !rol) {
        throw errorConEstado(400, 'Faltan datos obligatorios (nombre, ci, contraseña, rol).');
    }
    validarRol(rol);
    validarAutoriza(autoriza_asistencias);
    validarContrasenia(contrasenia, ci);
    validarActivo(activo);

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
                autoriza_asistencias,
                activo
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
    const { nombre, ci, telefono, correo, contrasenia, rol, activo, autoriza_asistencias, horarios } = datos;

    if (rol !== undefined) validarRol(rol);
    validarAutoriza(autoriza_asistencias);
    validarActivo(activo);

    return await sequelize.transaction(async (t) => {
        const empleado = await Empleado.findByPk(id, { transaction: t });
        if (!empleado) return null;

        await verificarQueQuedaUnAdmin(empleado, { rol, activo }, t);

        // Pone en fila dos ediciones a la vez de la misma agenda (ver guardarAgenda, #275)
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
        if (autoriza_asistencias !== undefined) empleado.autoriza_asistencias = autoriza_asistencias;

        // Una contraseña vacía no cambia la actual, ni la revisa: la que se guardó antes de la regla de
        // RF-73 sigue sirviendo hasta que el administrador la cambie
        const sinCambio = contrasenia === undefined || contrasenia === null || String(contrasenia).trim() === '';
        if (!sinCambio) {
            validarContrasenia(contrasenia, empleado.ci);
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
