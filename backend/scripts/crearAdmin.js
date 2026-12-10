'use strict';

// npm run admin:crear (#188): crea el primer administrador de un servidor real, o reemplaza los
// datos y la contraseña de uno existente, SIN cargar el seed (que tiene contraseñas públicas).
//
// Los datos se leen de variables de entorno (ADMIN_CI, ADMIN_NOMBRE, ADMIN_CONTRASENIA) o, si faltan,
// se piden por la terminal. La contraseña se pide sin mostrarla y nunca se escribe en el repo ni
// queda en el historial de la terminal (por eso no se pasa como argumento del comando).
//
// Si ya existe un empleado con esa CI (incluso desactivado o borrado), pasa a ser ADMIN activo con
// la contraseña nueva.

const readline = require('readline');

require('../src/config/env');

// ⚠ Valor de prueba: el largo mínimo definitivo de las contraseñas lo decide el dueño (#190).
const LARGO_MINIMO_CONTRASENIA = 8;
const CONTRASENIA_DEL_SEED = 'drg-desarrollo';

// Devuelve la lista de problemas de los datos (vacía si están bien).
function validarDatos({ ci, nombre, contrasenia }) {
    const problemas = [];
    if (!ci || !ci.trim()) problemas.push('La CI es obligatoria.');
    else if (ci.trim().length > 20) problemas.push('La CI no puede pasar de 20 caracteres.');
    if (!nombre || !nombre.trim()) problemas.push('El nombre es obligatorio.');
    else if (nombre.trim().length > 100) problemas.push('El nombre no puede pasar de 100 caracteres.');
    if (!contrasenia || contrasenia.length < LARGO_MINIMO_CONTRASENIA) {
        problemas.push(`La contraseña debe tener al menos ${LARGO_MINIMO_CONTRASENIA} caracteres.`);
    } else if (contrasenia === CONTRASENIA_DEL_SEED) {
        problemas.push('Esa contraseña es la pública del seed: elige otra.');
    }
    return problemas;
}

// Crea o reemplaza al administrador. Devuelve 'creado' o 'reemplazado'.
// Todo va en una transacción y la fila se bloquea, para que dos corridas a la vez no choquen.
async function crearOReemplazarAdmin(datos, { Empleado, sequelize } = require('../src/models')) {
    const problemas = validarDatos(datos);
    if (problemas.length > 0) throw new Error(problemas.join(' '));
    const ci = datos.ci.trim();
    const nombre = datos.nombre.trim();

    return sequelize.transaction(async (transaction) => {
        const existente = await Empleado.findOne({
            where: { ci },
            paranoid: false,
            lock: transaction.LOCK.UPDATE,
            transaction
        });
        if (!existente) {
            await Empleado.create(
                { ci, nombre, contrasenia: datos.contrasenia, rol: 'ADMIN', activo: true },
                { transaction }
            );
            return 'creado';
        }
        if (existente.deletedAt) await existente.restore({ transaction });
        // El hook beforeUpdate vuelve a cifrar la contraseña
        await existente.update({ nombre, contrasenia: datos.contrasenia, rol: 'ADMIN', activo: true }, { transaction });
        return 'reemplazado';
    });
}

function preguntar(interfaz, texto) {
    return new Promise((resolve) => interfaz.question(texto, resolve));
}

// Pide la contraseña sin mostrarla: se silencia la salida mientras se escribe.
async function preguntarOculto(interfaz, texto) {
    const salida = interfaz.output;
    process.stdout.write(texto);
    interfaz._writeToOutput = () => {};
    try {
        return await preguntar(interfaz, '');
    } finally {
        delete interfaz._writeToOutput;
        salida.write('\n');
    }
}

async function leerDatos() {
    const datos = {
        ci: process.env.ADMIN_CI,
        nombre: process.env.ADMIN_NOMBRE,
        contrasenia: process.env.ADMIN_CONTRASENIA
    };
    if (datos.ci && datos.nombre && datos.contrasenia) return datos;
    if (!process.stdin.isTTY) {
        throw new Error(
            'Faltan datos y no hay terminal para pedirlos: define ADMIN_CI, ADMIN_NOMBRE y ADMIN_CONTRASENIA.'
        );
    }
    const interfaz = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    try {
        datos.ci = datos.ci || (await preguntar(interfaz, 'CI del administrador: '));
        datos.nombre = datos.nombre || (await preguntar(interfaz, 'Nombre completo: '));
        if (!datos.contrasenia) {
            const primera = await preguntarOculto(interfaz, 'Contraseña: ');
            const segunda = await preguntarOculto(interfaz, 'Repite la contraseña: ');
            if (primera !== segunda) throw new Error('Las contraseñas no coinciden.');
            datos.contrasenia = primera;
        }
    } finally {
        interfaz.close();
    }
    return datos;
}

async function main() {
    const datos = await leerDatos();
    const modelos = require('../src/models');
    // Sequelize imprime cada consulta: con la de INSERT saldría el hash de la contraseña en la terminal
    modelos.sequelize.options.logging = false;
    try {
        const accion = await crearOReemplazarAdmin(datos, modelos);
        console.log(`Administrador ${accion} (CI ${datos.ci.trim()}). Ya puede entrar al sistema.`);
    } finally {
        await modelos.sequelize.close();
    }
}

if (require.main === module) {
    main().catch((error) => {
        console.error(`No se pudo crear el administrador: ${error.message}`);
        process.exit(1);
    });
}

module.exports = { crearOReemplazarAdmin, validarDatos, LARGO_MINIMO_CONTRASENIA };
