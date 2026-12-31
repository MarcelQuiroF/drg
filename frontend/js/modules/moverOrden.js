// Mover la orden abierta a otra mesa (#38, #434, RF-55). Ninguna mesa viene elegida: un toque de más no manda la
// cuenta a otra mesa. El servidor decide de verdad (libre, activa y sin una reserva próxima, RN-15) y su mensaje se
// muestra tal cual.
import { authFetch } from '../api.js';
import { escaparHTML, mostrarNotificacion, trabajando } from '../utils.js';
import { nombreMesa } from '../mesasDelSalon.js';
import { destinosParaMover } from '../ventanasOrden.js';
import { prepararDialogo } from './dialogo.js';

const ID = 'dialogo-mover-orden';

/** Las mesas, la separación entre reservas y la hora del servidor. Lanza si no se pudieron leer las mesas. */
async function leerDestinos(mesaActualId) {
    const [resMesas, resConfiguracion] = await Promise.all([
        authFetch('/mesas?activo=true'),
        authFetch('/configuracion').catch(() => null)
    ]);
    if (!resMesas.ok) throw new Error('No se pudieron leer las mesas');
    const mesas = await resMesas.json();
    const filas = resConfiguracion?.ok ? await resConfiguracion.json() : [];
    const separacion = Number(filas.find((f) => f.clave === 'ventana_bloqueo')?.valor ?? NaN);
    const ahora = new Date(resMesas.headers.get('Date') ?? Date.now());
    const actual = mesas.find((m) => m.id === Number(mesaActualId));
    return {
        actual: actual ? nombreMesa(actual) : 'la orden',
        destinos: destinosParaMover(mesas, mesaActualId, Number.isFinite(separacion) ? separacion : null, ahora)
    };
}

function filaHTML({ id, nombre, capacidad, proxima, bloqueo }, elegida) {
    const estadoHTML = bloqueo ? 'disabled' : id === elegida ? 'checked' : '';
    const proximaHTML = proxima ? ` · <span class="mover-proxima">${escaparHTML(proxima)}</span>` : '';
    const bloqueoHTML = bloqueo ? `<span class="mover-bloqueo">${escaparHTML(bloqueo)}</span>` : '';
    return `<label class="opcion mover-fila">
        <input type="radio" name="mesa-destino" value="${escaparHTML(id)}" ${estadoHTML}>
        <span class="mover-textos">
            <span class="mover-mesa">${escaparHTML(nombre)}</span>
            <span class="mover-detalle">${escaparHTML(capacidad)}${proximaHTML}</span>
            ${bloqueoHTML}
        </span>
    </label>`;
}

export async function abrirMoverOrden(ordenId, mesaActualId, alMover) {
    if (!ordenId) {
        mostrarNotificacion('Sin orden', 'Esta mesa no tiene una orden abierta para mover.');
        return;
    }

    let datos;
    try {
        datos = await leerDestinos(mesaActualId);
    } catch (error) {
        console.error(error);
        mostrarNotificacion('Error', 'No se pudieron cargar las mesas.');
        return;
    }
    // Un doble toque no abre dos ventanas
    if (document.getElementById(ID)) return;

    const titulo = datos.actual === 'la orden' ? 'Mover la orden' : `Mover ${datos.actual}`;
    const dialogo = document.createElement('dialog');
    dialogo.id = ID;
    dialogo.className = 'ventana ventana-orden';
    dialogo.setAttribute('aria-labelledby', 'mover-orden-titulo');
    dialogo.innerHTML = `
        <header class="ventana-cabecera">
            <h2 id="mover-orden-titulo">${escaparHTML(titulo)} a otra mesa</h2>
            <button type="button" class="ventana-cerrar boton-plano" data-cerrar aria-label="Cerrar">&times;</button>
        </header>
        <div class="ventana-cuerpo">
            <p class="mover-error" role="alert" hidden></p>
            <div class="mover-filas" role="radiogroup" aria-label="Mesas libres"></div>
        </div>
        <footer class="ventana-pie">
            <p class="motivo-apagado" id="mover-orden-motivo"></p>
            <div class="ventana-botones">
                <button type="button" class="btn-secondary" data-cerrar autofocus>Cancelar</button>
                <button type="button" class="btn-primary mover-confirmar" disabled>Mover</button>
            </div>
        </footer>`;

    const filas = dialogo.querySelector('.mover-filas');
    const motivo = dialogo.querySelector('#mover-orden-motivo');
    const confirmar = dialogo.querySelector('.mover-confirmar');
    let elegida = null;

    const pintarBoton = () => {
        const hayDestinos = datos.destinos.some((d) => !d.bloqueo);
        const destino = datos.destinos.find((d) => d.id === elegida);
        confirmar.hidden = !hayDestinos;
        confirmar.disabled = !destino;
        confirmar.textContent = destino ? `Mover a ${destino.nombre}` : 'Mover';
        motivo.hidden = Boolean(destino);
        motivo.textContent = hayDestinos ? 'Elige la mesa de destino.' : 'No hay mesas libres a las que mover.';
    };
    const pintar = () => {
        if (!datos.destinos.some((d) => d.id === elegida && !d.bloqueo)) elegida = null;
        filas.querySelectorAll('.mover-fila').forEach((fila) => fila.remove());
        filas.insertAdjacentHTML('beforeend', datos.destinos.map((d) => filaHTML(d, elegida)).join(''));
        pintarBoton();
    };

    filas.onchange = (e) => {
        elegida = Number(e.target.value);
        pintarBoton();
    };
    confirmar.onclick = async () => {
        const destino = elegida;
        const error = dialogo.querySelector('.mover-error');
        confirmar.disabled = true;
        error.hidden = true;
        try {
            const r = await trabajando(confirmar, () =>
                authFetch(`/ordenes/${ordenId}/mover`, { method: 'POST', body: JSON.stringify({ mesa_id: destino }) })
            );
            if (r.ok) {
                dialogo.close();
                alMover(destino);
                return;
            }
            error.textContent = (await r.json().catch(() => ({}))).message || 'No se pudo mover la orden.';
            error.hidden = false;
            // La mesa pudo ocuparse o recibir una reserva mientras se elegía: se muestra cómo está ahora
            datos = await leerDestinos(mesaActualId);
            pintar();
        } catch (fallo) {
            console.error('Error moviendo la orden:', fallo);
            error.textContent = 'No se pudo mover la orden. Revisa la conexión.';
            error.hidden = false;
            pintarBoton();
        }
    };

    prepararDialogo(dialogo);
    dialogo.addEventListener('close', () => dialogo.remove());
    pintar();
    document.body.appendChild(dialogo);
    dialogo.showModal();
}
