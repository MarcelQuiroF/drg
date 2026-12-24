// Pregunta de la caja al abrir una orden en una mesa reservada (RF-06, #49): "es el cliente de la reserva" o
// cancelar. Escape y cerrar el diálogo cuentan como cancelar: la llegada solo se marca con el botón.
import { textoReserva } from '../reservaMesa.js';

/** @returns {Promise<boolean>} true si el personal confirmó que es el cliente de la reserva */
export function preguntarReserva(reserva) {
    const dialogo = document.getElementById('plantilla-reserva-mesa').content.firstElementChild.cloneNode(true);
    dialogo.querySelector('.reserva-mesa-datos').textContent = textoReserva(reserva);
    document.body.appendChild(dialogo);
    return new Promise((resolver) => {
        dialogo.addEventListener('close', () => {
            dialogo.remove();
            resolver(dialogo.returnValue === 'llego');
        });
        dialogo.showModal();
    });
}
