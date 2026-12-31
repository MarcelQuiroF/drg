import { authFetch } from '../api.js';
import { textoDinero, textoFechaHora } from '../utils.js';
import { prepararRespaldos } from './adminRespaldos.js';

// El orden de las preguntas lo fija la pantalla: GET /configuracion llega ordenado por clave
const ORDEN = [
    'minutos_tolerancia',
    'ventana_llegada',
    'ventana_bloqueo',
    'modo_cobro_juegos',
    'precio_entrada',
    'avisar_comida_sin_entregar'
];
const FALTAN_MINUTOS = 'Escribe los minutos, sin decimales';

export function armarReservas(claves, datos) {
    const configuraciones = claves.map((clave) => {
        const valor = datos[clave];
        if (valor === '' || !Number.isInteger(Number(valor))) throw new Error(FALTAN_MINUTOS);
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

// Los interruptores de las Dragomonedas se guardan como 1 y 0
const esSiNo = (campo) => campo?.tipo === 'ENTERO' && campo.minimo === 0 && campo.maximo === 1;

export function mostrarValor(campo, valor) {
    if (valor === null || valor === undefined) return '—';
    const opcion = campo?.opciones?.find((item) => item.valor === valor);
    if (opcion) return opcion.etiqueta;
    if (esSiNo(campo)) return Number(valor) === 1 ? 'sí' : 'no';
    if (campo?.unidad === 'Bs') return textoDinero(valor);
    return campo?.unidad ? `${valor} ${campo.unidad}` : String(valor);
}

export function textoCambio(campo, anterior, nuevo) {
    const texto = (valor) => {
        const mostrado = mostrarValor(campo, valor);
        // Las opciones son frases («No avisar»): entre comillas se ve dónde empieza y termina cada una
        return campo?.opciones?.some((item) => item.valor === valor) ? `«${mostrado}»` : mostrado;
    };
    const { unidad } = campo ?? {};
    // «De 45 a 60 min»: la unidad una sola vez. El dinero la lleva adelante, en los dos
    const desde = unidad && unidad !== 'Bs' && anterior !== null && anterior !== undefined ? anterior : texto(anterior);
    return `De ${desde} a ${texto(nuevo)}`;
}

// Las dos columnas de una fila del historial, cada una con su línea principal y la de abajo
export function filaCambio(cambio, campo) {
    return [
        [textoFechaHora(cambio.fecha), cambio.empleado?.nombre ?? '—'],
        [cambio.etiqueta, textoCambio(campo, cambio.valor_anterior, cambio.valor_nuevo)]
    ];
}

// Lo escrito en un formulario, para saber si cambió: «10» y «10.00» son el mismo número
export function huella(valores) {
    return JSON.stringify(valores, (clave, valor) =>
        typeof valor === 'string' && valor.trim() !== '' && Number.isFinite(Number(valor)) ? Number(valor) : valor
    );
}

// «Guardar» queda apagado mientras lo escrito sea igual a lo último guardado
function vigilarCambios(formulario, leer) {
    const boton = formulario.querySelector('[type="submit"]');
    let guardado = huella(leer());
    const revisar = () => {
        boton.disabled = huella(leer()) === guardado;
    };
    formulario.addEventListener('input', revisar);
    formulario.addEventListener('change', revisar);
    revisar();
    return {
        boton,
        revisar,
        guardar(valores = leer()) {
            guardado = huella(valores);
            revisar();
        }
    };
}

async function pedir(ruta, datos) {
    const opciones = datos ? { method: 'PUT', body: JSON.stringify(datos) } : {};
    const respuesta = await authFetch('/configuracion' + ruta, opciones);
    const cuerpo = await respuesta.json();
    if (!respuesta.ok) throw new Error(cuerpo.message || 'No se pudo completar la solicitud.');
    return cuerpo;
}

function elemento(etiqueta, texto, propiedades = {}) {
    const nuevo = Object.assign(document.createElement(etiqueta), propiedades);
    if (texto !== undefined) nuevo.textContent = texto;
    return nuevo;
}

// La pregunta y su ayuda a la izquierda; el control y su unidad a la derecha
function crearCampo(campo) {
    const id = `ajuste-${campo.clave}`;
    const control = elemento(campo.tipo === 'OPCION' ? 'select' : 'input', undefined, { id });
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
    if (campo.unidad === 'min') {
        control.addEventListener('invalid', () => {
            const { valueMissing, badInput, stepMismatch } = control.validity;
            if (valueMissing || badInput || stepMismatch) control.setCustomValidity(FALTAN_MINUTOS);
        });
        control.addEventListener('input', () => control.setCustomValidity(''));
    }

    const texto = elemento('div', undefined, { className: 'ajuste-texto' });
    texto.append(
        elemento('label', campo.etiqueta, { htmlFor: id }),
        elemento('small', campo.ayuda, { id: `${id}-ayuda` })
    );
    const valor = elemento('span', undefined, { className: 'ajuste-valor' });
    const descrito = [`${id}-ayuda`];
    if (campo.unidad) {
        const unidad = elemento('span', campo.unidad, { id: `${id}-unidad` });
        descrito.push(unidad.id);
        valor.append(...(campo.unidad === 'Bs' ? [unidad, control] : [control, unidad]));
    } else {
        valor.append(control);
    }
    control.setAttribute('aria-describedby', descrito.join(' '));

    const fila = elemento('div', undefined, { className: 'ajuste' });
    fila.append(texto, valor);
    return fila;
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
    grupo.prepend(...[...campos].sort((a, b) => ORDEN.indexOf(a.clave) - ORDEN.indexOf(b.clave)).map(crearCampo));
    grupo.disabled = false;
    const leer = () => Object.fromEntries(new FormData(formulario));
    const cambios = vigilarCambios(formulario, leer);
    formulario.addEventListener('submit', async (evento) => {
        evento.preventDefault();
        const datos = leer();
        cambios.boton.setAttribute('aria-busy', 'true');
        grupo.disabled = true;
        estado.textContent = 'Guardando…';
        try {
            await pedir(ruta, armarPedido(datos));
            cambios.guardar(datos);
            estado.textContent = mensajeExito;
            actualizarHistorial();
        } catch (error) {
            estado.textContent = error.message;
        } finally {
            cambios.boton.removeAttribute('aria-busy');
            grupo.disabled = false;
            // Recién ahora: un fieldset apagado no entrega sus valores a FormData
            cambios.revisar();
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
            ['PORCENTAJE', '% del día'],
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
    const quitar = elemento('button', 'Quitar', { type: 'button', className: 'btn-add btn-neutro' });
    const nombrar = () =>
        quitar.setAttribute('aria-label', minutos.value ? `Quitar: tramo de ${minutos.value} min` : 'Quitar el tramo');
    minutos.addEventListener('input', nombrar);
    nombrar();
    quitar.onclick = () => fila.remove();
    fila.append(condicion, minutos, elemento('span', 'min tarde'), ...controlesDeValor('atraso', tramo, 1), quitar);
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

    const leer = () => ({
        falta: leerFila(fila('falta')),
        permiso: leerFila(fila('permiso')),
        atrasos: [...tramos.children].map(leerFila)
    });
    // Se crea con la primera carga: antes no hay con qué comparar
    let cambios;

    function pintar(datos) {
        for (const motivo of ['falta', 'permiso']) {
            fila(motivo).replaceChildren(fila(motivo).firstElementChild, ...controlesDeValor(motivo, datos[motivo], 0));
        }
        tramos.replaceChildren(...datos.atrasos.map(filaTramo));
        const cambio = datos.ultimo_cambio;
        formulario.querySelector('#ultimo-cambio-asistencias').textContent = cambio
            ? `Último cambio: ${textoFechaHora(cambio.fecha)}, ${cambio.empleado?.nombre ?? '—'}`
            : '';
    }

    formulario.querySelector('#agregar-tramo').onclick = () => {
        tramos.append(filaTramo({ condicion: 'DESDE', minutos: '', tipo: 'PORCENTAJE', valor: '' }));
        tramos.lastElementChild.querySelector('input').focus();
    };
    // Agregar o quitar un tramo también es un cambio; el clic llega aquí después de hacerlo
    formulario.addEventListener('click', () => cambios?.revisar());
    formulario.addEventListener('submit', async (evento) => {
        evento.preventDefault();
        const datos = leer();
        cambios.boton.setAttribute('aria-busy', 'true');
        grupo.disabled = true;
        estado.textContent = 'Guardando…';
        try {
            pintar(await pedir('/asistencias', datos));
            cambios.guardar();
            estado.textContent = 'Cambios guardados.';
        } catch (error) {
            estado.textContent = error.message;
        } finally {
            cambios.boton.removeAttribute('aria-busy');
            grupo.disabled = false;
        }
    });
    try {
        pintar(await pedir('/asistencias'));
        grupo.disabled = false;
        cambios = vigilarCambios(formulario, leer);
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
    prepararRespaldos(vista.querySelector('#config-respaldos'), vista.querySelector('#aviso-respaldo'));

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
                for (const [principal, secundario] of filaCambio(cambio, campo)) {
                    fila.insertCell().append(elemento('span', principal), elemento('small', secundario));
                }
            }
            vista.querySelector('#historial-configuracion').hidden = !cambios.length;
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
