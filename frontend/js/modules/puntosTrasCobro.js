import { authFetch } from '../api.js';
import { leerCelular } from '../../puntos/telefono.js';
import { armarAsignacion, generarClave } from '../puntos.js';

async function consultarSaldo(telefono, estadoSaldo, dialogo, signal) {
    try {
        const res = await authFetch('/puntos/saldos', {
            method: 'POST',
            body: JSON.stringify({ telefonos: [telefono] }),
            signal
        });
        const datos = await res.json().catch(() => ({}));
        if (signal.aborted || !dialogo.open) return;
        const saldo = datos.saldos?.find((registro) => registro.telefono === telefono);
        if (!res.ok || !saldo) {
            estadoSaldo.textContent = datos.message || 'No se pudo consultar el saldo.';
            return;
        }
        estadoSaldo.textContent = saldo.nuevo ? 'Número nuevo' : `Saldo actual: ${saldo.puntos} Dragomonedas`;
    } catch {
        if (!signal.aborted && dialogo.open) estadoSaldo.textContent = 'Error de conexión al consultar el saldo.';
    }
}

function agregarFila(contenedor, dialogo) {
    const fila = document.getElementById('plantilla-puntos-fila').content.firstElementChild.cloneNode(true);
    const celular = fila.querySelector('[name="telefono"]');
    const estadoSaldo = fila.querySelector('small');
    let consulta;

    celular.addEventListener('input', () => {
        consulta?.abort();
        estadoSaldo.textContent = '';
        const telefono = leerCelular(celular.value);
        if (telefono === null) return;
        consulta = new AbortController();
        estadoSaldo.textContent = 'Consultando saldo…';
        void consultarSaldo(telefono, estadoSaldo, dialogo, consulta.signal);
    });

    fila.querySelector('button').addEventListener('click', () => {
        consulta?.abort();
        fila.remove();
        dialogo.querySelector('.puntos-agregar').focus();
    });
    contenedor.append(fila);
    return celular;
}

export function abrirPuntosTrasCobro(cobroId, mensajeCobro, hayVuelto) {
    const clave = generarClave();
    const dialogo = document.getElementById('plantilla-puntos-tras-cobro').content.firstElementChild.cloneNode(true);
    const avisoCobro = dialogo.querySelector('.puntos-aviso-cobro');
    avisoCobro.textContent = mensajeCobro;
    avisoCobro.classList.toggle('puntos-aviso-con-vuelto', hayVuelto);

    const formulario = dialogo.querySelector('form');
    const campos = formulario.querySelector('fieldset');
    const filas = formulario.querySelector('.puntos-filas');
    const guardar = formulario.querySelector('[type="submit"]');
    const cerrar = formulario.querySelector('.puntos-cerrar');
    const error = formulario.querySelector('[role="alert"]');
    const resumen = formulario.querySelector('.puntos-resumen');

    const mostrarError = (mensaje) => {
        error.textContent = mensaje;
        error.hidden = !mensaje;
    };

    formulario.querySelector('.puntos-agregar').addEventListener('click', () => agregarFila(filas, dialogo).focus());
    cerrar.addEventListener('click', () => dialogo.close());
    dialogo.addEventListener('cancel', (evento) => {
        if (cerrar.disabled) evento.preventDefault();
    });
    dialogo.addEventListener('close', () => dialogo.remove());

    formulario.addEventListener('submit', async (evento) => {
        evento.preventDefault();
        if (guardar.disabled) return;
        mostrarError('');

        let cuerpo;
        try {
            const entradas = Array.from(filas.children, (fila) => ({
                telefono: fila.querySelector('[name="telefono"]').value,
                puntos: fila.querySelector('[name="puntos"]').value
            }));
            cuerpo = armarAsignacion(clave, cobroId, entradas);
        } catch (error) {
            mostrarError(error.message);
            return;
        }

        campos.disabled = guardar.disabled = cerrar.disabled = true;
        let permitirReintento = true;
        guardar.setAttribute('aria-busy', 'true');
        try {
            const res = await authFetch('/puntos/asignaciones', { method: 'POST', body: JSON.stringify(cuerpo) });
            const datos = await res.json().catch(() => ({}));
            if (res.status === 409 && datos.codigo === 'CLAVE_USADA') {
                permitirReintento = false;
                mostrarError('Un intento anterior ya guardó las Dragomonedas de esta asignación.');
                cerrar.textContent = 'Cerrar';
                return;
            }
            if (!res.ok || !Array.isArray(datos.lineas)) {
                mostrarError(datos.message || 'No se pudieron confirmar las Dragomonedas.');
                return;
            }

            const lista = resumen.querySelector('ul');
            for (const linea of datos.lineas) {
                const detalle = document.createElement('li');
                detalle.textContent = `${linea.telefono} · Nuevo saldo: ${linea.saldo} Dragomonedas`;
                lista.append(detalle);
            }
            permitirReintento = false;
            campos.hidden = guardar.hidden = true;
            resumen.hidden = false;
            cerrar.textContent = 'Cerrar';
        } catch {
            mostrarError('Error de conexión al guardar las Dragomonedas.');
        } finally {
            guardar.removeAttribute('aria-busy');
            campos.disabled = guardar.disabled = !permitirReintento;
            cerrar.disabled = false;
            if (!permitirReintento) cerrar.focus();
        }
    });

    const primerCelular = agregarFila(filas, dialogo);
    document.body.append(dialogo);
    try {
        dialogo.showModal();
        primerCelular.focus();
    } catch (error) {
        dialogo.remove();
        throw error;
    }
}
