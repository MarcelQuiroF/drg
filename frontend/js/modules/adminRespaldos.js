// Respaldos de la base en el panel del administrador (#75, RF-54): el estado y el botón van en Configuración,
// y en la pantalla de inicio solo sale un aviso si algo anda mal.
import { authFetch } from '../api.js';
import { textoFechaHora } from '../utils.js';

const ORIGENES = {
    DIARIO: 'el de cada madrugada',
    CIERRE: 'al cerrar el día',
    MANUAL: 'hecho a mano',
    ACTUALIZACION: 'antes de actualizar el sistema'
};

export function tamanoLegible(bytes) {
    return bytes < 1024 * 1024
        ? `${Math.max(1, Math.round(bytes / 1024))} KB`
        : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

// Lo que hay que resolver, del más grave al menos. Vacío si está todo bien. `grave`: sale en el aviso de
// arriba de Configuración; lo demás es algo por decidir y va dentro de la tarjeta de respaldos.
export function problemasDeRespaldo(estado) {
    const grave = (titulo, detalle) => ({ titulo, detalle, grave: true });
    if (!estado.configurado) {
        return [
            grave(
                'Los datos no se están guardando en ninguna copia',
                'Los respaldos no están configurados en este servidor. Avisa a quien lo instaló.'
            )
        ];
    }
    const problemas = [];
    if (!estado.ultimo) {
        problemas.push(grave('Todavía no hay ningún respaldo', 'Toca Respaldar ahora para hacer el primero.'));
    } else if (estado.atrasado) {
        problemas.push(
            grave(
                'El último respaldo tiene más de un día',
                `Es del ${textoFechaHora(estado.ultimo.fecha)}. Toca Respaldar ahora.`
            )
        );
    }
    if (estado.ultimo_error) {
        const { fecha, mensaje } = estado.ultimo_error;
        problemas.push(grave('El último respaldo falló', `${textoFechaHora(fecha)}: ${mensaje}`));
    }
    if (!estado.copia_externa_configurada) {
        // ⚠ P-14: dónde va la copia de afuera está por decidir; no es algo que se rompió
        problemas.push({
            titulo: 'No hay copia fuera del servidor',
            detalle: 'No hay copia fuera del servidor: si se pierde el servidor, se pierden también los respaldos.',
            grave: false
        });
    } else if (estado.ultimo?.copia_externa?.estado === 'FALLO') {
        problemas.push(
            grave(
                'La última copia no salió del servidor',
                `Si se pierde el servidor, se pierde también el respaldo. (${estado.ultimo.copia_externa.error})`
            )
        );
    }
    return problemas;
}

export function resumenDeRespaldo(estado) {
    if (!estado.ultimo) return [];
    const { fecha, tamano, origen } = estado.ultimo;
    const comoSeHizo = ORIGENES[origen] ? `, ${ORIGENES[origen]}` : '';
    const lineas = [`Último respaldo: ${textoFechaHora(fecha)} (${tamanoLegible(tamano)}${comoSeHizo}).`];
    if (estado.ultima_copia_externa) {
        lineas.push(`Última copia fuera del servidor: ${textoFechaHora(estado.ultima_copia_externa)}.`);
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

function bloqueDeProblema({ titulo, detalle }) {
    const bloque = document.createElement('div');
    const encabezado = document.createElement('strong');
    encabezado.textContent = titulo;
    bloque.append(encabezado, ...parrafos([detalle]));
    return bloque;
}

export async function prepararRespaldos(seccion, aviso) {
    const datos = seccion.querySelector('#respaldo-datos');
    const notas = seccion.querySelector('#respaldo-notas');
    // El botón y su mensaje van juntos: en el aviso de arriba si hay un problema, y si no, en la tarjeta
    const respaldar = seccion.querySelector('.respaldar');
    const mensaje = respaldar.querySelector('#respaldo-mensaje');
    const boton = respaldar.querySelector('#respaldar-ahora');

    function pintar(estado) {
        const problemas = problemasDeRespaldo(estado);
        const graves = problemas.filter((problema) => problema.grave);
        aviso.querySelector('#respaldo-graves').replaceChildren(...graves.map(bloqueDeProblema));
        aviso.hidden = graves.length === 0;
        const resumen = resumenDeRespaldo(estado);
        const porDecidir = problemas.filter((problema) => !problema.grave).map((problema) => problema.detalle);
        datos.replaceChildren(...parrafos(resumen));
        notas.replaceChildren(...parrafos(porDecidir));
        // Sin respaldos configurados el servidor siempre responde 409: no se ofrece el botón
        boton.hidden = !estado.configurado;
        (graves.length ? aviso : seccion).append(respaldar);
        seccion.hidden = !estado.configurado || (graves.length > 0 && !resumen.length && !porDecidir.length);
    }

    boton.addEventListener('click', async () => {
        boton.setAttribute('aria-busy', 'true');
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
        boton.removeAttribute('aria-busy');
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
