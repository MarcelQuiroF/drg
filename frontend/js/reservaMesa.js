// Aviso al abrir una orden en una mesa reservada (RF-06, #49), para la caja y la PWA del mesero. Sin DOM, para
// probarlo con node --test. El servidor decide si la mesa está apartada (409 MESA_RESERVADA); aquí solo se arma la
// pregunta con lo que respondió.
import { horaLocal } from './utils.js';

export const MESA_RESERVADA = 'MESA_RESERVADA';

/**
 * @param {{ hora: string, cantidad_personas: number|null, cliente: string|null }} reserva la del error del servidor
 * @returns {string} "Ana reservó esta mesa para las 20:00 (4 personas)."
 */
export function textoReserva({ hora, cantidad_personas: personas, cliente }) {
    const quien = cliente || 'Un cliente sin nombre registrado';
    const cuantos = personas ? ` (${personas} ${personas === 1 ? 'persona' : 'personas'})` : '';
    return `${quien} reservó esta mesa para las ${horaLocal(hora)}${cuantos}.`;
}

/**
 * Abre la orden y, si la mesa está reservada, pregunta antes de seguir. Si mientras se preguntaba la mesa quedó con
 * otra reserva, vuelve a preguntar por esa: un "sí" vale solo para la reserva que se mostró.
 * @param {(reservaId: number|null) => Promise<{ ok: boolean, datos: object }>} abrir   POST /ordenes
 * @param {(reserva: object) => Promise<boolean>} preguntar
 * @returns {Promise<{ ok: boolean, datos: object }|null>} la respuesta del servidor, o null si se canceló
 */
export async function abrirConfirmandoReserva(abrir, preguntar) {
    let reservaId = null;
    for (;;) {
        const respuesta = await abrir(reservaId);
        if (respuesta.ok || respuesta.datos.codigo !== MESA_RESERVADA) return respuesta;
        if (!(await preguntar(respuesta.datos.reserva))) return null;
        reservaId = respuesta.datos.reserva.id;
    }
}
