'use strict';

// Registro de accesos (RNF-12, #192): quién entró y qué intentos fallaron, para poder responder "¿desde
// cuándo y desde dónde están probando contraseñas?". Una línea de JSON por evento.
//
// Va en archivos y no en una tabla: los respaldos de la base se guardan meses (ADR-004), así que una tabla
// sobreviviría en ellos mucho más que la semana que definió el dueño. Hay un archivo por día de Bolivia y
// el propio sistema borra los viejos, sin depender de cómo esté configurado el servidor.
//
// Sin datos personales (RNF-06): nunca la contraseña, el token ni el nombre. El empleado va por su id, y la
// CI escrita, enmascarada. Quien llama no pasa nada más: `registrarAcceso` solo escribe los campos de abajo.
const logger = require('../config/logger');
const { detalleError } = require('../utils/detalleError');
const fs = require('fs');
const path = require('path');
const reloj = require('./reloj');
const { fechaLocal, horaLocalDe } = require('./fechas');

// RNF-12: una semana. Cada evento se guarda 7 días completos y se borra al terminar el día en que los cumple
const DIAS_QUE_SE_GUARDAN = 7;
const UN_DIA_MS = 24 * 60 * 60 * 1000;
const UNA_HORA_MS = 60 * 60 * 1000;
const NOMBRE = /^accesos-(\d{4}-\d{2}-\d{2})\.log$/;

// Se lee en cada uso para que las pruebas usen su propia carpeta
const carpeta = () => process.env.REGISTRO_ACCESOS_DIR || path.join(__dirname, '..', '..', 'logs');

// Los últimos 3 caracteres: alcanzan para ver que insisten con la misma CI. De un texto corto no se muestra
// nada, porque 3 caracteres serían casi todo.
function enmascararCi(ci) {
    const texto = String(ci ?? '').trim();
    return texto.length > 5 ? `***${texto.slice(-3).toUpperCase()}` : '***';
}

/**
 * Anota un evento. Nunca lanza: si el disco falla, el empleado tiene que poder entrar igual.
 * @param {'login'|'firma'|'permiso'} evento
 * @param {'correcto'|'fallido'|'bloqueado'|'denegado'} resultado
 */
function registrarAcceso(evento, resultado, { ip, dispositivo, ci, empleadoId, aplicacion, motivo, permiso } = {}) {
    const ahora = reloj.ahora();
    const dia = fechaLocal(ahora);
    // JSON.stringify quita los campos sin valor y escapa los saltos de línea: nadie puede inventar una línea
    // del registro escribiéndola en el campo de la CI
    const linea = JSON.stringify({
        fecha: `${dia}T${horaLocalDe(ahora)}-04:00`, // hora de Bolivia, la misma que el nombre del archivo
        nivel: resultado === 'correcto' ? 'info' : 'warn',
        evento,
        resultado,
        motivo,
        ip,
        // Todo el local comparte la IP: el comienzo del id de la cookie (al azar) distingue el equipo (#303)
        dispositivo: dispositivo?.slice(0, 8),
        empleado_id: empleadoId,
        ci: ci === undefined ? undefined : enmascararCi(ci),
        aplicacion,
        permiso
    });
    try {
        fs.mkdirSync(carpeta(), { recursive: true, mode: 0o700 });
        // Síncrono: son pocas líneas, quedan en orden y no se pierden si el proceso se reinicia
        fs.appendFileSync(path.join(carpeta(), `accesos-${dia}.log`), `${linea}\n`, { mode: 0o600 });
    } catch (error) {
        logger.error({ error: detalleError(error) }, 'No se pudo escribir el registro de accesos');
    }
}

/** Borra los archivos con más de una semana. Solo toca los `accesos-AAAA-MM-DD.log` de la carpeta. */
function borrarAccesosViejos() {
    const primerDia = fechaLocal(new Date(reloj.ahora().getTime() - DIAS_QUE_SE_GUARDAN * UN_DIA_MS));
    try {
        for (const archivo of fs.readdirSync(carpeta())) {
            const dia = NOMBRE.exec(archivo)?.[1];
            if (dia && dia < primerDia) fs.rmSync(path.join(carpeta(), archivo), { force: true });
        }
    } catch (error) {
        // ENOENT: todavía no hubo ningún acceso
        if (error.code !== 'ENOENT')
            logger.error({ error: detalleError(error) }, 'No se pudo limpiar el registro de accesos');
    }
}

/** Al arrancar y cada hora, aunque nadie inicie sesión. `unref`: no impide que el proceso termine. */
function programarLimpieza() {
    borrarAccesosViejos();
    return setInterval(borrarAccesosViejos, UNA_HORA_MS).unref();
}

module.exports = { registrarAcceso, borrarAccesosViejos, programarLimpieza, enmascararCi, DIAS_QUE_SE_GUARDAN };
