import { authFetch } from '../api.js';
import { textoDinero, textoFechaHora } from '../utils.js';
import { prepararRespaldos } from './adminRespaldos.js';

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

export function armarCierre(datos) {
    return { avisar_comida_sin_entregar: datos.avisar_comida_sin_entregar };
}

export function mostrarValor(campo, valor) {
    if (valor === null || valor === undefined) return '—';
    const opcion = campo?.opciones?.find((item) => item.valor === valor);
    if (opcion) return opcion.etiqueta;
    if (campo?.unidad === 'Bs') return textoDinero(valor);
    return campo?.unidad ? `${valor} ${campo.unidad}` : String(valor);
}

export function filaCambio(cambio, campo) {
    return [
        textoFechaHora(cambio.fecha),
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

// ---- Descuentos de asistencia (#335) ----

function opciones(nombre, etiqueta, valores, elegido) {
    const control = document.createElement('select');
    control.dataset.campo = nombre;
    control.setAttribute('aria-label', etiqueta);
    for (const [valor, texto] of valores) control.add(new Option(texto, valor, false, valor === elegido));
    return control;
}

function numero(nombre, etiqueta, valor, { min, max, step = '1' }) {
    const control = document.createElement('input');
    Object.assign(control, { type: 'number', required: true, min, max, step });
    control.value = valor;
    control.dataset.campo = nombre;
    control.setAttribute('aria-label', etiqueta);
    return control;
}

// El valor y su unidad. Los límites cambian con la unidad; los que valen son los del servidor.
function controlesDeValor(nombre, { tipo, valor }, minimo) {
    const cantidad = numero('valor', `Descuento: ${nombre}`, valor, { min: minimo });
    const unidad = opciones(
        'tipo',
        `Unidad: ${nombre}`,
        [
            ['PORCENTAJE', '% del pago del día'],
            ['MONTO', 'Bs fijos']
        ],
        tipo
    );
    const limitar = () => {
        const esMonto = unidad.value === 'MONTO';
        cantidad.max = esMonto ? '9999.99' : '100';
        cantidad.step = esMonto ? '0.01' : '1';
        cantidad.min = esMonto && minimo ? '0.01' : minimo;
    };
    unidad.onchange = limitar;
    limitar();
    return [cantidad, unidad];
}

function filaTramo(tramo) {
    const fila = document.createElement('div');
    fila.className = 'descuento-asistencia';
    const condicion = opciones(
        'condicion',
        'Desde o más de',
        [
            ['DESDE', 'Desde'],
            ['MAS_DE', 'Más de']
        ],
        tramo.condicion
    );
    const minutos = numero('minutos', 'Minutos de atraso', tramo.minutos, { min: 0, max: 1439 });
    const quitar = document.createElement('button');
    quitar.type = 'button';
    quitar.className = 'btn-add';
    quitar.textContent = 'Quitar';
    quitar.onclick = () => fila.remove();
    fila.append(condicion, minutos, 'min', ...controlesDeValor('atraso', tramo, 1), quitar);
    return fila;
}

// De los controles a lo que espera la API: los números, como número
export function armarDescuento(campos) {
    const dato = { ...campos };
    for (const clave of ['valor', 'minutos']) if (clave in dato) dato[clave] = Number(dato[clave]);
    return dato;
}

const leerFila = (fila) =>
    armarDescuento(
        Object.fromEntries([...fila.querySelectorAll('[data-campo]')].map((c) => [c.dataset.campo, c.value]))
    );

async function prepararAsistencias(vista) {
    const formulario = vista.querySelector('#config-asistencias');
    const grupo = formulario.querySelector('fieldset');
    const estado = formulario.querySelector('[role="status"]');
    const tramos = formulario.querySelector('#tramos-atraso');
    const fila = (motivo) => formulario.querySelector(`[data-motivo="${motivo}"]`);

    function pintar(datos) {
        for (const motivo of ['falta', 'permiso']) {
            fila(motivo).replaceChildren(fila(motivo).firstElementChild, ...controlesDeValor(motivo, datos[motivo], 0));
        }
        tramos.replaceChildren(...datos.atrasos.map(filaTramo));
        const cambio = datos.ultimo_cambio;
        formulario.querySelector('#ultimo-cambio-asistencias').textContent = cambio
            ? `Último cambio: ${cambio.empleado?.nombre ?? '—'}, ${textoFechaHora(cambio.fecha)}`
            : '';
    }

    formulario.querySelector('#agregar-tramo').onclick = () => {
        tramos.append(filaTramo({ condicion: 'DESDE', minutos: '', tipo: 'PORCENTAJE', valor: '' }));
        tramos.lastElementChild.querySelector('input').focus();
    };
    formulario.addEventListener('submit', async (evento) => {
        evento.preventDefault();
        const datos = {
            falta: leerFila(fila('falta')),
            permiso: leerFila(fila('permiso')),
            atrasos: [...tramos.children].map(leerFila)
        };
        grupo.disabled = true;
        estado.textContent = 'Guardando…';
        try {
            pintar(await pedir('/asistencias', datos));
            estado.textContent = 'Cambios guardados.';
        } catch (error) {
            estado.textContent = error.message;
        } finally {
            grupo.disabled = false;
        }
    });
    try {
        pintar(await pedir('/asistencias'));
        grupo.disabled = false;
    } catch (error) {
        estado.textContent = 'No se pudieron cargar los descuentos. ' + error.message;
    }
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

    prepararAsistencias(vista);
    prepararRespaldos(vista.querySelector('#config-respaldos'));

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
        prepararFormulario(
            vista.querySelector('#config-cierre'),
            catalogo.filter((campo) => campo.grupo === 'cierre'),
            '/cierre',
            armarCierre,
            actualizarHistorial
        );
        estado.hidden = true;
    } catch (error) {
        estado.textContent = 'No se pudo cargar la configuración. ' + error.message;
    }
    await actualizarHistorial();
}
