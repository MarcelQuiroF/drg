// Lo que dicen las ventanas de la orden (#434): quitar algo, no poder quitarlo y a qué mesa se puede mover.
// Sin DOM, para probarlo con node --test.
import { textoCapacidad, textoProximaReserva } from './mesasDelSalon.js';
import { numeroDeMesa, textoMesa } from './utils.js';

export const ITEM_EN_PREPARACION = 'ITEM_EN_PREPARACION';

const nombreArea = (zona) => (zona === 'CAFETERIA' ? 'Cafetería' : 'Cocina');

/**
 * El aviso de que cocina o cafetería ya empezó lo que se quiere quitar (RF-76).
 * @param {{ nombre: string, zona: string, cantidad: number }} linea
 * @param {number} empezadas las que dice el error del servidor
 */
export function textoNoSePuedeQuitar({ nombre, zona, cantidad }, empezadas) {
    let cuantas = `los ${empezadas}`;
    if (empezadas < cantidad) cuantas = `${empezadas} de ${cantidad}`;
    else if (empezadas === 1) cuantas = 'lo';
    const verbo = cuantas === 'lo' ? 'ya lo empezó' : `ya empezó ${cuantas}`;
    const cobrar = empezadas === 1 ? 'Si no se va a cobrar' : 'Si no se van a cobrar';
    return {
        titulo: `No se puede quitar ${nombre}`,
        hecho: `${nombreArea(zona)} ${verbo}.`,
        salida: `${cobrar}, usa Descuento y escribe el motivo.`
    };
}

/**
 * La pregunta antes de quitar una línea o un descuento.
 * @param {{ tipo: string, nombre?: string, monedas?: number }} item `monedas`: las de un canje de Dragomonedas
 */
export function textoQuitar({ tipo, nombre, monedas }) {
    if (tipo === 'descuento') {
        let texto = nombre ? `«${nombre}» deja de restarse de la cuenta.` : 'La cuenta vuelve a subir.';
        if (monedas) {
            texto =
                monedas === 1 ? 'La Dragomoneda vuelve al cliente.' : `Las ${monedas} Dragomonedas vuelven al cliente.`;
        }
        return { titulo: 'Quitar el descuento', texto, boton: 'Quitar descuento' };
    }
    const que = tipo === 'entrada' ? 'la entrada' : nombre;
    return { titulo: `Quitar ${que}`, texto: 'Sale de la orden.', boton: 'Quitar' };
}

/**
 * Las filas de "Mover a otra mesa" (RF-55): las mesas sin orden. Una con una reserva cercana sale apagada (RN-15):
 * es solo para no hacer perder el tiempo, quien decide es el servidor.
 * @param {object[]} mesas de GET /mesas?activo=true
 * @param {number|null} separacion `ventana_bloqueo`, en minutos; sin el dato no se apaga ninguna
 * @param {Date} ahora la hora del servidor: el reloj de la caja puede estar mal
 */
export function destinosParaMover(mesas, mesaActualId, separacion, ahora) {
    const actual = mesas.find((m) => m.id === Number(mesaActualId));
    const limite = separacion === null ? -Infinity : ahora.getTime() + separacion * 60_000;

    return mesas
        .filter((m) => m.id !== Number(mesaActualId) && m.estado !== 1 && !m.orden_abierta)
        .map((mesa) => {
            // Vienen ordenadas por hora y sin las que ya vencieron
            const reserva = mesa.Reservas?.[0];
            const cercana = Boolean(reserva) && new Date(reserva.hora).getTime() <= limite;
            const texto = reserva ? textoProximaReserva(reserva, ahora) : '';
            // Con el número repetido el piso ya va en el nombre de la mesa: no se escribe dos veces
            const pisoEnElNombre = textoMesa(mesa) !== numeroDeMesa(mesa);
            const piso = !pisoEnElNombre && mesa.piso_id !== actual?.piso_id ? mesa.Piso?.nombre : '';
            return {
                id: mesa.id,
                nombre: textoMesa(mesa),
                capacidad: [piso, textoCapacidad(mesa)].filter(Boolean).join(' · '),
                proxima: cercana ? '' : texto,
                bloqueo: cercana ? `${texto}: no se puede mover aquí` : ''
            };
        });
}
