// Respaldos de la base en el panel del administrador (#75, RF-54): el estado y el botón van en Configuración,
// y en la pantalla de inicio solo sale un aviso si algo anda mal.
import { authFetch } from '../api.js';
import { fechaLocalISO, horaLocal } from '../utils.js';

const ORIGENES = {
    DIARIO: 'el de cada madrugada',
    CIERRE: 'al cerrar el día',
    MANUAL: 'hecho a mano',
    ACTUALIZACION: 'antes de actualizar el sistema'
};

const fechaYHora = (fecha) => `${fechaLocalISO(fecha)} ${horaLocal(fecha)}`;

export function tamanoLegible(bytes) {
    return bytes < 1024 * 1024
        ? `${Math.max(1, Math.round(bytes / 1024))} KB`
        : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// Lo que hay que resolver, del más grave al menos. Vacío si está todo bien.
export function problemasDeRespaldo(estado) {
    if (!estado.configurado)
        return ['Los respaldos no están configurados en este servidor: los datos no se están guardando.'];
    const problemas = [];
    if (!estado.ultimo) problemas.push('Todavía no hay ningún respaldo.');
    else if (estado.atrasado) problemas.push('El último respaldo tiene más de un día.');
    if (estado.ultimo_error) {
        const { fecha, mensaje } = estado.ultimo_error;
        problemas.push(`El intento del ${fechaYHora(fecha)} falló: ${mensaje}`);
    }
    if (!estado.copia_externa_configurada) {
        problemas.push('No hay copia fuera del servidor: si se pierde el servidor, se pierden también los respaldos.');
    } else if (estado.ultimo?.copia_externa?.estado === 'FALLO') {
        problemas.push(`No se pudo guardar la copia fuera del servidor: ${estado.ultimo.copia_externa.error}`);
    }
    return problemas;
}

export function resumenDeRespaldo(estado) {
    if (!estado.ultimo) return [];
    const { fecha, tamano, origen } = estado.ultimo;
    const comoSeHizo = ORIGENES[origen] ? `, ${ORIGENES[origen]}` : '';
    const lineas = [`Último respaldo: ${fechaYHora(fecha)} (${tamanoLegible(tamano)}${comoSeHizo}).`];
    if (estado.ultima_copia_externa) {
        lineas.push(`Última copia fuera del servidor: ${fechaYHora(estado.ultima_copia_externa)}.`);
    }
    lineas.push(`Respaldos guardados: ${estado.guardados}.`);
    return lineas;
}

// En el inicio no se avisa lo que falta configurar (una vez, al instalar), solo lo que dejó de funcionar, y sin
// el mensaje técnico
export function avisoDeInicio({ configurado, ultimo, atrasado, ultimo_error: error }) {
    if (!configurado) return null;
    let aviso;
    if (!ultimo) aviso = 'todavía no hay ningún respaldo de los datos.';
    else if (atrasado) aviso = 'el último respaldo de los datos tiene más de un día.';
    else if (error) aviso = 'el último intento falló.';
    else if (ultimo.copia_externa?.estado === 'FALLO') aviso = 'no se pudo guardar la copia fuera del servidor.';
    return aviso ? `Respaldos: ${aviso} El detalle está en Configuración.` : null;
}

async function pedir(opciones = {}) {
    const respuesta = await authFetch('/respaldos', opciones);
    const cuerpo = await respuesta.json().catch(() => ({}));
    if (!respuesta.ok) throw new Error(cuerpo.message || 'No se pudo completar la solicitud.');
    return cuerpo;
}

const parrafos = (textos) =>
    textos.map((texto) => {
        const parrafo = document.createElement('p');
        parrafo.textContent = texto;
        return parrafo;
    });

export async function prepararRespaldos(seccion) {
    const datos = seccion.querySelector('#respaldo-datos');
    const problemas = seccion.querySelector('#respaldo-problemas');
    const mensaje = seccion.querySelector('#respaldo-mensaje');
    const boton = seccion.querySelector('#respaldar-ahora');

    function pintar(estado) {
        datos.replaceChildren(...parrafos(resumenDeRespaldo(estado)));
        problemas.replaceChildren(...parrafos(problemasDeRespaldo(estado)));
        boton.disabled = !estado.configurado;
    }

    boton.addEventListener('click', async () => {
        boton.disabled = true;
        mensaje.textContent = 'Haciendo el respaldo…';
        let resultado;
        try {
            const estado = await pedir({ method: 'POST' });
            pintar(estado);
            resultado =
                estado.ultimo.copia_externa.estado === 'FALLO'
                    ? 'El respaldo quedó en el servidor, pero no se pudo copiar afuera.'
                    : 'Respaldo hecho.';
        } catch (error) {
            resultado = error.message;
            // El fallo quedó anotado en el servidor: se vuelve a leer para mostrarlo con su fecha
            await pedir().then(pintar, () => {});
        }
        boton.disabled = false;
        mensaje.textContent = resultado;
    });

    try {
        pintar(await pedir());
        mensaje.textContent = '';
    } catch (error) {
        mensaje.textContent = 'No se pudo cargar el estado de los respaldos. ' + error.message;
    }
}

export async function avisarRespaldos(aviso) {
    try {
        const texto = avisoDeInicio(await pedir());
        aviso.hidden = !texto;
        aviso.textContent = texto ?? '';
    } catch {
        // El inicio son los reportes: si esto falla, se ve igual en Configuración
    }
}
