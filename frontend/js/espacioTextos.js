// Lo que Pisos y mesas (#449) filtra y escribe, sin DOM para poder probarlo.
import { normalizar } from './mesasDelSalon.js';

const personas = (n) => (n === 1 ? '1 persona' : `${n} personas`);

// '2 a 4 personas'; si el mínimo y el máximo coinciden, '4 personas'
export function textoCapacidad({ cantidadMinima, cantidadMaxima }) {
    const minimo = cantidadMinima ?? cantidadMaxima;
    return minimo === cantidadMaxima ? personas(cantidadMaxima) : `${minimo} a ${personas(cantidadMaxima)}`;
}

// `estado`: 'all', 'active' o 'inactive'. Una mesa se encuentra también por el nombre de su piso
export function filtrarEspacios(lista, { estado, busqueda }) {
    const buscado = normalizar(busqueda);
    return lista.filter((item) => {
        if (estado !== 'all' && (item.activo !== false) !== (estado === 'active')) return false;
        // Por el número, que es lo que muestra la tabla (#521), y por el nombre
        const numero = item.Piso ? `Mesa ${item.numero}` : '';
        return normalizar(`${numero} ${item.nombre} ${item.Piso?.nombre ?? ''}`).includes(buscado);
    });
}

export const mesasActivasDelPiso = (mesas, pisoId) =>
    mesas.filter((mesa) => mesa.piso_id === pisoId && mesa.activo !== false).length;

// Los pisos activos y, al editar, el de la mesa aunque esté desactivado
export const pisosParaElegir = (pisos, mesa = null) =>
    pisos.filter((piso) => piso.activo !== false || piso.id === mesa?.piso_id);

const enLista = (cosas) => (cosas.length < 2 ? cosas.join('') : `${cosas.slice(0, -1).join(', ')} y ${cosas.at(-1)}`);

// Nombra solo lo que falta. `campos`: [[valor, 'el nombre'], ...]
export function textoDeLoQueFalta(campos) {
    const faltan = campos.filter(([valor]) => !String(valor).trim()).map(([, como]) => como);
    if (faltan.length === 0) return '';
    return `${faltan.length === 1 ? 'Falta' : 'Faltan'} ${enLista(faltan)}.`;
}

export function problemaDelPiso({ nombre, numero }) {
    const falta = textoDeLoQueFalta([
        [nombre, 'el nombre'],
        [numero, 'el nivel']
    ]);
    if (falta) return falta;
    return Number.isInteger(Number(numero)) ? '' : 'El nivel es un número entero.';
}

export function problemaDeLaMesa({ nombre, numero, piso, minimo, maximo }) {
    const falta = textoDeLoQueFalta([
        [nombre, 'el nombre'],
        [numero, 'el número'],
        [piso, 'el piso'],
        [minimo, 'el mínimo de personas'],
        [maximo, 'el máximo de personas']
    ]);
    if (falta) return falta;
    if (![numero, minimo, maximo].every((valor) => Number.isInteger(Number(valor)))) {
        return 'El número y las personas van en números enteros.';
    }
    if (Number(minimo) < 1) return 'El mínimo es de 1 persona.';
    return Number(minimo) > Number(maximo) ? 'El mínimo no puede ser mayor que el máximo.' : '';
}

// Cuerpos del POST y del PUT a partir de lo escrito. `activo` es lo elegido en «Estado» (#520)
export const cuerpoDelPiso = ({ nombre, numero, activo }) => ({ nombre, numero: Number(numero), activo });

export const cuerpoDeLaMesa = ({ nombre, numero, piso, minimo, maximo, activo }) => ({
    nombre,
    numero: Number(numero),
    piso_id: Number(piso),
    cantidadMinima: Number(minimo),
    cantidadMaxima: Number(maximo),
    activo
});
