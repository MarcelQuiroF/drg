import { authFetch } from '../api.js';
import { fechaLocalISO, horaLocal } from '../utils.js';

export function armarReservas(claves, datos) {
    const configuraciones = claves.map((clave) => {
        const valor = datos[clave];
        if (valor === '' || !Number.isInteger(Number(valor))) throw new Error('Ingresa minutos enteros.');
        return { clave, valor: Number(valor) };
    });
    return { configuraciones };
}

export function armarCobro(datos) {
    return { modo_cobro_juegos: datos.modo_cobro_juegos, precio_entrada: datos.precio_entrada };
}

export function mostrarValor(campo, valor) {
    if (valor === null || valor === undefined) return '—';
    const opcion = campo?.opciones?.find((item) => item.valor === valor);
    if (opcion) return opcion.etiqueta;
    return campo?.unidad ? `${valor} ${campo.unidad}` : String(valor);
}

export function filaCambio(cambio, campo) {
    return [
        `${fechaLocalISO(cambio.fecha)} ${horaLocal(cambio.fecha)}`,
        cambio.empleado?.nombre ?? '—',
        cambio.etiqueta,
        mostrarValor(campo, cambio.valor_anterior),
        mostrarValor(campo, cambio.valor_nuevo)
    ];
}

async function pedir(ruta, datos) {
    const opciones = datos ? { method: 'PUT', body: JSON.stringify(datos) } : {};
    const respuesta = await authFetch('/configuracion' + ruta, opciones);
    const cuerpo = await respuesta.json();
    if (!respuesta.ok) throw new Error(cuerpo.message || 'No se pudo completar la solicitud.');
    return cuerpo;
}

function crearCampo(campo) {
    const etiqueta = document.createElement('label');
    etiqueta.textContent = campo.unidad ? `${campo.etiqueta} (${campo.unidad})` : campo.etiqueta;
    const control = document.createElement(campo.tipo === 'OPCION' ? 'select' : 'input');
    if (campo.tipo === 'OPCION') {
        for (const opcion of campo.opciones) control.add(new Option(opcion.etiqueta, opcion.valor));
    } else {
        control.type = 'number';
        control.min = campo.minimo;
        control.max = campo.maximo;
        control.step = campo.tipo === 'DINERO' ? '0.01' : '1';
    }
    control.name = campo.clave;
    control.required = true;
    control.value = campo.valor;
    etiqueta.append(control);
    return etiqueta;
}

function prepararFormulario(
    formulario,
    campos,
    ruta,
    armarPedido,
    actualizarHistorial,
    mensajeExito = 'Cambios guardados.'
) {
    const grupo = formulario.querySelector('fieldset');
    const estado = formulario.querySelector('[role="status"]');
    grupo.prepend(...campos.map(crearCampo));
    grupo.disabled = false;
    formulario.addEventListener('submit', async (evento) => {
        evento.preventDefault();
        const datos = Object.fromEntries(new FormData(formulario));
        grupo.disabled = true;
        estado.textContent = 'Guardando…';
        try {
            await pedir(ruta, armarPedido(datos));
            estado.textContent = mensajeExito;
            actualizarHistorial();
        } catch (error) {
            estado.textContent = error.message;
        } finally {
            grupo.disabled = false;
        }
    });
}

export async function initAdminConfiguracion() {
    const vista = document.getElementById('admin-configuracion');
    const estado = vista.querySelector('#estado-catalogo');
    const aviso = vista.querySelector('#estado-historial');
    const cuerpo = vista.querySelector('tbody');
    vista.querySelector('#abrir-puntos').addEventListener('click', (evento) => {
        evento.preventDefault();
        document.getElementById('menu-admin-puntos').click();
    });

    let catalogo = [];
    let consulta = 0;
    async function actualizarHistorial() {
        const actual = ++consulta;
        aviso.textContent = 'Cargando historial…';
        try {
            const cambios = await pedir('/cambios?limite=50');
            if (consulta !== actual) return;
            cuerpo.replaceChildren();
            for (const cambio of cambios) {
                const campo = catalogo.find((item) => item.clave === cambio.clave);
                const fila = cuerpo.insertRow();
                for (const valor of filaCambio(cambio, campo)) fila.insertCell().textContent = valor;
            }
            aviso.textContent = cambios.length ? '' : 'Todavía no hay cambios.';
        } catch (error) {
            if (consulta === actual) aviso.textContent = 'No se pudo actualizar el historial. ' + error.message;
        }
    }

    try {
        catalogo = await pedir('');
        const reservas = catalogo.filter((campo) => campo.grupo === 'reservas');
        const claves = reservas.map((campo) => campo.clave);
        prepararFormulario(
            vista.querySelector('#config-reservas'),
            reservas,
            '',
            (datos) => armarReservas(claves, datos),
            actualizarHistorial
        );
        const cobro = catalogo.filter((campo) => campo.grupo === 'cobro');
        prepararFormulario(
            vista.querySelector('#config-cobro'),
            cobro,
            '/cobro',
            armarCobro,
            actualizarHistorial,
            'Cambios guardados. Las órdenes abiertas siguen con el modo y el precio con que empezaron.'
        );
        estado.hidden = true;
    } catch (error) {
        estado.textContent = 'No se pudo cargar la configuración. ' + error.message;
    }
    await actualizarHistorial();
}
