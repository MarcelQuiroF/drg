// Lo que la pantalla de empleados (#447) filtra y escribe, sin DOM para poder probarlo.
import { normalizar } from './mesasDelSalon.js';

// RF-73: el servidor exige lo mismo (backend/src/utils/contrasenia.js); aquí solo se avisa antes de enviar
export const LARGO_MINIMO_CONTRASENIA = 8;

const DIAS = Object.freeze({
    LUNES: 'lunes',
    MARTES: 'martes',
    MIERCOLES: 'miércoles',
    JUEVES: 'jueves',
    VIERNES: 'viernes',
    SABADO: 'sábado',
    DOMINGO: 'domingo'
});
const ORDEN_DIAS = Object.keys(DIAS);

// Los tres filtros se suman. `dia`: 'all', un día o 'SIN_ASIGNAR'
export function filtrarEmpleados(empleados, { estado, dia, busqueda }) {
    const buscado = normalizar(busqueda);
    return empleados.filter((emp) => {
        const horarios = emp.Horarios ?? [];
        if (estado !== 'all' && emp.activo !== (estado === 'active')) return false;
        if (dia === 'SIN_ASIGNAR' && horarios.length > 0) return false;
        if (dia !== 'all' && dia !== 'SIN_ASIGNAR' && !horarios.some((h) => h.dia === dia)) return false;
        return normalizar(emp.nombre).includes(buscado) || normalizar(emp.ci).includes(buscado);
    });
}

// '16:00:00' se muestra como '16:00'; los segundos que no son cero se conservan
export const horaSinSegundos = (hora) => String(hora ?? '').replace(/^(\d\d:\d\d):00$/, '$1');

const mayuscula = (texto) => texto.charAt(0).toUpperCase() + texto.slice(1);

// Una línea por día, de lunes a domingo: 'Lunes, 16:00 a 23:00'
export function lineasDelHorario(horarios) {
    return [...horarios]
        .sort((a, b) => ORDEN_DIAS.indexOf(a.dia) - ORDEN_DIAS.indexOf(b.dia))
        .map((h) => {
            const dia = mayuscula(DIAS[h.dia] ?? h.dia);
            const salida = horaSinSegundos(h.hora_salida);
            // Un horario viejo puede no tener salida
            return `${dia}, ${horaSinSegundos(h.hora_entrada)} ${salida ? `a ${salida}` : '(sin hora de salida)'}`;
        });
}

const enLista = (cosas) => (cosas.length < 2 ? cosas.join('') : `${cosas.slice(0, -1).join(', ')} y ${cosas.at(-1)}`);

// Nombra solo lo que falta. Al editar, la contraseña vacía significa "no cambiarla"
export function textoDeLoQueFalta({ nombre, ci, telefono, contrasenia }, editando) {
    const faltan = [
        [nombre, 'el nombre completo'],
        [ci, 'el CI'],
        [telefono, 'el celular'],
        [editando ? 'no se pide' : contrasenia, 'la contraseña']
    ]
        .filter(([valor]) => !valor.trim())
        .map(([, como]) => como);
    if (faltan.length === 0) return '';
    return `${faltan.length === 1 ? 'Falta' : 'Faltan'} ${enLista(faltan)}.`;
}

export function textoDeContraseniaCorta(contrasenia) {
    // [...texto] cuenta caracteres, como el servidor
    if (!contrasenia.trim() || [...contrasenia].length >= LARGO_MINIMO_CONTRASENIA) return '';
    return `La contraseña necesita al menos ${LARGO_MINIMO_CONTRASENIA} caracteres.`;
}

// '16:00' y '16:00:30' como segundos del día, para comparar
const segundos = (hora) => {
    const [h, m, s = 0] = hora.split(':').map(Number);
    return h * 3600 + m * 60 + s;
};

// Cuerpo del POST o PUT a partir de lo escrito. `horarios` solo llega si se cambió la agenda, y la contraseña
// vacía significa "no cambiarla"
export function cuerpoDelEmpleado({ nombre, ci, telefono, correo, contrasenia, rol, autoriza, activo, horarios }) {
    const cuerpo = {
        nombre,
        ci,
        telefono,
        rol,
        // '' = según su rol (RF-43, ADR-017)
        autoriza_asistencias: autoriza === '' ? null : autoriza === 'true',
        correo: correo.trim() !== '' ? correo : null,
        activo
    };
    if (horarios !== undefined) cuerpo.horarios = horarios;
    if (contrasenia.trim() !== '') cuerpo.contrasenia = contrasenia;
    return cuerpo;
}

// El primer día marcado que no se puede guardar: { dia, campo: 'entrada' | 'salida', mensaje }, o null
export function problemaDelHorario(filas) {
    for (const { dia, entrada, salida } of filas) {
        const nombre = DIAS[dia];
        if (!entrada) return { dia, campo: 'entrada', mensaje: `Falta a qué hora entra el ${nombre}.` };
        if (!salida) return { dia, campo: 'salida', mensaje: `Falta a qué hora sale el ${nombre}.` };
        if (segundos(salida) < segundos(entrada)) {
            return { dia, campo: 'salida', mensaje: `El ${nombre} sale antes de entrar.` };
        }
        if (segundos(salida) === segundos(entrada)) {
            return { dia, campo: 'salida', mensaje: `El ${nombre} entra y sale a la misma hora.` };
        }
    }
    return null;
}
