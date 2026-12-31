// Pregunta de la caja al abrir una orden en una mesa reservada (RF-06, #49, #434): "es el cliente de la reserva" o
// "elegir otra mesa". Escape, la × y elegir otra mesa no marcan la llegada: solo el botón.
import { textoReserva } from '../reservaMesa.js';
import { prepararDialogo } from './dialogo.js';

/**
 * @param {object} reserva la del error del servidor
 * @param {{ mesa: string, alElegirOtra: () => void }} opciones `mesa`: su nombre, para el título
 * @returns {Promise<boolean>} true si el personal confirmó que es el cliente de la reserva
 */
export function preguntarReserva(reserva, { mesa, alElegirOtra }) {
    const dialogo = document.getElementById('plantilla-reserva-mesa').content.firstElementChild.cloneNode(true);
    dialogo.querySelector('h2').textContent = `${mesa} está reservada`;
    dialogo.querySelector('.reserva-mesa-datos').textContent = textoReserva(reserva);
    document.body.appendChild(dialogo);
    // Tocar fuera no la cierra: es una pregunta
    prepararDialogo(dialogo, { cerrarFuera: false });
    return new Promise((resolver) => {
        dialogo.addEventListener('close', () => {
            dialogo.remove();
            resolver(dialogo.returnValue === 'llego');
            if (dialogo.returnValue === 'otra') alElegirOtra();
        });
        dialogo.showModal();
    });
}
