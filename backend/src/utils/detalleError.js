'use strict';

function enmascarar(texto) {
    return texto.replace(/eyJ[\w-]+\.[\w-]+\.[\w-]+|\d{5,}/g, '[oculto]');
}

// El mensaje original puede incluir stderr o rutas de configuración. Solo se
// registra el diagnóstico escrito por la aplicación.
function errorDeRespaldo(mensaje, mensajeRegistro = mensaje) {
    return Object.assign(new Error(mensaje), { mensajeRegistro });
}

function detalleError(error, vistos = new Set()) {
    if (!error || typeof error !== 'object' || vistos.has(error)) return;
    vistos.add(error);
    const nombre = typeof error.name === 'string' && /^[A-Za-z]+Error$/.test(error.name) ? error.name : 'Error';
    const stack = typeof error.stack === 'string' ? error.stack : '';
    // Un mensaje multilínea también puede contener texto que parece una llamada.
    const encabezado = `${error.name}: ${error.message}`;
    const llamadas = stack.startsWith(encabezado) ? stack.slice(encabezado.length) : stack;
    const traza = llamadas
        .split(/\r?\n/)
        .filter((linea) => /^ {4}at .+:\d+:\d+\)?$/.test(linea))
        .map((linea) => enmascarar(linea.replace(/([ (])(?:[A-Za-z]:)?[\\/][^()]*[\\/]/g, '$1')));
    const detalle = { nombre, traza };
    const db = error.parent ?? error.original ?? error;
    const sqlstate = typeof db.code === 'string' && /^[0-9A-Z]{5}$/.test(db.code);
    if (
        nombre.startsWith('Sequelize') ||
        db.name === 'error' ||
        db.severity ||
        db.sql ||
        error.sql ||
        (sqlstate && !db.code.startsWith('E'))
    ) {
        if (sqlstate && !db.code.startsWith('E')) detalle.sqlstate = db.code;
        for (const campo of ['constraint', 'table', 'column']) {
            if (typeof db[campo] === 'string' && /^[a-z_][a-z_0-9]*$/.test(db[campo]) && !/\d{5}/.test(db[campo]))
                detalle[campo] = db[campo];
        }
    } else {
        const sistema = typeof error.code === 'string' && /^E[A-Z]+$/.test(error.code);
        if (sistema) detalle.codigo = error.code;
        const tecnico = ['TypeError', 'ReferenceError', 'RangeError'].includes(nombre);
        const servidor = nombre === 'Error' && (error.status >= 500 || error.statusCode >= 500);
        const mensaje = error.mensajeRegistro ?? (tecnico || servidor || sistema ? error.message : undefined);
        if (nombre !== 'SyntaxError' && typeof mensaje === 'string') detalle.mensaje = enmascarar(mensaje);
    }
    const causa = detalleError(error.cause, vistos);
    if (causa) detalle.cause = causa;
    return detalle;
}

module.exports = { detalleError, errorDeRespaldo };
