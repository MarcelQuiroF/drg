// Lo que muestra la pantalla de Mesas (#403, RF-01): en qué columna va cada mesa y qué dice su tarjeta. Sin DOM, para
// probarlo con node --test. `ahora` es la hora del servidor: el reloj de la caja puede estar mal.
import { fechaLocalISO, horaLocal, sumarDias } from './utils.js';

// ⚠ Valor de prueba, pendiente de definir con el dueño: desde cuántos minutos abierta se resalta una mesa.
export const MINUTOS_MESA_LARGA = 120;

// `estado` de la mesa en la base (0 libre, 1 ocupada, 3 reservada). Cualquier otro valor cuenta como libre.
const COLUMNA_POR_ESTADO = { 1: 'ocupadas', 3: 'reservadas' };

// El nombre que le puso el administrador, «Mesa 1 (Ventana)» (#433). Es obligatorio en la base
export const nombreMesa = ({ nombre }) => nombre;

// Se sigue buscando por el número, escrito «01» o «Mesa 1», aunque el nombre ya no lo diga
const nombresParaBuscar = ({ numero, nombre }) => [nombre, `Mesa ${numero}`, `Mesa ${String(numero).padStart(2, '0')}`];

const personas = (n) => `${n} ${n === 1 ? 'persona' : 'personas'}`;

export const textoCapacidad = ({ cantidadMinima: min, cantidadMaxima: max }) =>
    min && min < max ? `${min} a ${personas(max)}` : personas(max);

export const minutosAbierta = (desde, ahora) => Math.max(0, Math.floor((new Date(ahora) - new Date(desde)) / 60_000));

/** 20 → "20 min"; 65 → "1 h 05 min" */
export function textoDuracion(minutos) {
    const horas = Math.floor(minutos / 60);
    const resto = minutos % 60;
    return horas ? `${horas} h ${String(resto).padStart(2, '0')} min` : `${resto} min`;
}

// "" si la reserva es de hoy (o quedó atrasada pasada la medianoche), "mañana" o "28/12"
function diaDeReserva(hora, ahora) {
    const hoy = fechaLocalISO(ahora);
    const dia = fechaLocalISO(hora);
    if (dia <= hoy) return '';
    if (dia === sumarDias(hoy, 1)) return 'mañana';
    const [, mes, numero] = dia.split('-');
    return `${numero}/${mes}`;
}

/** "21:00", "mañana 21:00" o "28/12 21:00" */
export const horaDeReserva = ({ hora }, ahora) => `${diaDeReserva(hora, ahora)} ${horaLocal(hora)}`.trim();

/** "Reserva a las 21:00", "Reserva mañana a las 21:00" o "Reserva el 28/12 a las 21:00" */
export function textoProximaReserva({ hora }, ahora) {
    const dia = diaDeReserva(hora, ahora);
    const cuando = dia && dia !== 'mañana' ? `el ${dia}` : dia;
    return ['Reserva', cuando, 'a las', horaLocal(hora)].filter(Boolean).join(' ');
}

const clienteDe = ({ cliente }) => cliente || 'Cliente sin nombre';

export const textoCliente = (reserva) =>
    [clienteDe(reserva), reserva.cantidad_personas && personas(reserva.cantidad_personas)].filter(Boolean).join(' · ');

// "mesa 1", "01" o el nombre que le puso el administrador, sin distinguir mayúsculas ni tildes
export const normalizar = (texto) =>
    String(texto ?? '')
        .normalize('NFD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/\s+/g, ' ')
        .trim();

export function buscarMesas(mesas, texto) {
    const buscado = normalizar(texto);
    if (!buscado) return mesas;
    return mesas.filter((mesa) => nombresParaBuscar(mesa).some((nombre) => normalizar(nombre).includes(buscado)));
}

/**
 * @param {object[]} mesas de GET /mesas, ya ordenadas por número
 * @returns {{ ocupadas: object[], reservadas: object[], disponibles: object[] }}
 */
export function agruparPorEstado(mesas) {
    const columnas = { ocupadas: [], reservadas: [], disponibles: [] };
    for (const mesa of mesas) columnas[COLUMNA_POR_ESTADO[mesa.estado] ?? 'disponibles'].push(mesa);
    return columnas;
}

/**
 * Los textos de una tarjeta, según la columna en que va.
 * - `lateral`: arriba a la derecha (tiempo abierta o capacidad). `larga`: pasó MINUTOS_MESA_LARGA.
 * - `principal`: lo grande (total de la cuenta u hora de la reserva).
 * - `detalle`: debajo (cliente y personas). `proxima`: la reserva que viene.
 * - `lista`: las reservas que se ven al señalar la tarjeta, si dicen algo que la tarjeta no muestra.
 */
export function datosDeTarjeta(mesa, columna, ahora) {
    const reservas = mesa.Reservas ?? [];
    const enLista = (lista) => lista.map((r) => `${horaDeReserva(r, ahora)} · ${clienteDe(r)}`);
    const vacia = { nombre: nombreMesa(mesa), lateral: '', larga: false, principal: '', detalle: '', proxima: '' };

    if (columna === 'ocupadas') {
        // Solo las de hoy: son las que apuran a quien atiende la mesa
        const deHoy = reservas.filter((r) => !diaDeReserva(r.hora, ahora));
        const orden = mesa.orden_abierta;
        const minutos = orden ? minutosAbierta(orden.abierta_en, ahora) : 0;
        return {
            ...vacia,
            lateral: orden ? textoDuracion(minutos) : '',
            larga: minutos >= MINUTOS_MESA_LARGA,
            principal: orden ? `Bs ${Number(orden.total).toFixed(2)}` : 'Sin orden',
            proxima: deHoy.length ? textoProximaReserva(deHoy[0], ahora) : '',
            lista: enLista(deHoy)
        };
    }
    if (columna === 'reservadas') {
        // Sin reservas solo unos segundos: la última venció y el servidor todavía no liberó la mesa (#51)
        const [reserva] = reservas;
        return {
            ...vacia,
            principal: reserva ? horaDeReserva(reserva, ahora) : 'Reservada',
            detalle: reserva ? textoCliente(reserva) : '',
            lista: reservas.length > 1 ? enLista(reservas) : []
        };
    }
    return {
        ...vacia,
        lateral: textoCapacidad(mesa),
        proxima: reservas.length ? textoProximaReserva(reservas[0], ahora) : '',
        lista: enLista(reservas)
    };
}

const ESTADO_HABLADO = { ocupadas: 'ocupada', reservadas: 'reservada', disponibles: 'disponible' };

/** Lo que lee un lector de pantalla: todo lo de la tarjeta en una frase */
export function descripcionDeTarjeta(datos, columna) {
    const abierta = columna === 'ocupadas' && datos.lateral ? `abierta hace ${datos.lateral}` : datos.lateral;
    const partes = [ESTADO_HABLADO[columna], abierta, datos.principal, datos.detalle, datos.proxima];
    const lista = datos.lista.length > 1 ? `. Próximas reservas: ${datos.lista.join(', ')}` : '';
    return [datos.nombre, ...partes.filter(Boolean)].join(', ') + lista;
}
