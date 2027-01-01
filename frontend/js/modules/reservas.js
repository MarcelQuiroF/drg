import { authFetch } from '../api.js';
import {
    mostrarNotificacion,
    cargarHTML,
    iniciarAutoRefresco,
    escaparHTML,
    fechaLocalISO,
    horaLocal,
    trabajando
} from '../utils.js';
import { coincideCliente } from '../cliente.js';
import {
    avisoDeCapacidad,
    datosDeCliente,
    errorDeTiempos,
    filasDeReservas,
    leerTiempos,
    opcionesDeMesa,
    opcionesDePiso,
    textoCancelar,
    textoDeClienteElegido
} from '../listaReservas.js';
import { prepararDialogo } from './dialogo.js';

const SIN_CONEXION = 'No se pudo guardar. Revisa la conexión y vuelve a intentarlo.';

let ID_RESERVA_EDICION = null;
let TODAS_LAS_MESAS = [];
let TODOS_LOS_PISOS = [];
// La mesa que ya tiene la reserva que se edita: se ofrece aunque esté desactivada
let MESA_DE_LA_RESERVA = null;
let TODOS_LOS_CLIENTES = [];
// Lo último que respondió el servidor, para preguntar antes de cancelar sin volver a pedirlo
let reservasEnPantalla = [];
let ahora = new Date();

const $ = (id) => document.getElementById(id);

// Con '' el mensaje se oculta
const mostrarError = (id, mensaje = '') => {
    const error = $(id);
    error.textContent = mensaje;
    error.hidden = !mensaje;
    // En una pantalla baja el mensaje puede quedar fuera de lo que se ve de la ventana
    if (mensaje) error.scrollIntoView({ block: 'nearest' });
};

/**
 * Envía lo de una ventana. El 403 se lee en la propia ventana: el aviso general quedaría tapado por ella.
 * @returns {Promise<object|null>} la respuesta del servidor, o null si ya se mostró el error
 */
async function enviar(boton, idError, url, { traducir = (mensaje) => mensaje, ...opciones }) {
    if (boton.hasAttribute('aria-busy')) return null;
    mostrarError(idError);
    try {
        return await trabajando(boton, async () => {
            const res = await authFetch(url, { avisarSinPermiso: false, ...opciones });
            const datos = await res.json().catch(() => ({}));
            if (res.ok) return datos;
            mostrarError(idError, datos.message ? traducir(datos.message) : 'No se pudo guardar.');
            return null;
        });
    } catch (error) {
        console.error(error);
        mostrarError(idError, SIN_CONEXION);
        return null;
    }
}

// La ventana no se cierra mientras algo está viajando
const preparar = (id) => {
    const dialogo = $(id);
    return prepararDialogo(dialogo, { puedeCerrar: () => !dialogo.querySelector('[aria-busy]') });
};

const ocultarResultados = () =>
    $('cliente-options-results').classList.replace('search-results-visible', 'search-results-hidden');

const filtrarClientes = (termino) => {
    const resultsContainer = $('cliente-options-results');
    const query = termino.toLowerCase().trim();

    if (!query) return ocultarResultados();

    // Un cliente creado en la caja (Dragomonedas, #164) puede no tener nombre: se busca y se muestra por su número
    const filtrados = TODOS_LOS_CLIENTES.filter((c) => coincideCliente(c, query));

    const opcionesHTML = filtrados.map((c) => {
        const { nombre, telefono } = datosDeCliente(c);
        const telefonoHTML = telefono ? `<span>${escaparHTML(telefono)}</span>` : '';
        return `
            <button type="button" class="search-option-item boton-plano" data-id="${Number(c.id)}">
                ${escaparHTML(nombre)}
                ${telefonoHTML}
            </button>
        `;
    });
    resultsContainer.innerHTML =
        opcionesHTML.join('') || '<div class="search-option-item">No se encontraron resultados</div>';
    resultsContainer.classList.replace('search-results-hidden', 'search-results-visible');
};

const seleccionarCliente = (cliente) => {
    $('cliente-search').value = textoDeClienteElegido(cliente);
    $('cliente-select-id').value = cliente.id;
    // La lista se oculta: el foco vuelve al campo, para seguir con Tab
    $('cliente-search').focus();
    ocultarResultados();
};

const mesaElegida = () => TODAS_LAS_MESAS.find((m) => m.id === Number($('mesa-select-form').value));

// RF-25 (#40): si la cantidad de personas supera la capacidad de la mesa elegida, se avisa en el
// formulario; se puede guardar igual (decisión de Marcelo, ⚠ confirmar con el dueño)
function revisarCapacidad() {
    const aviso = $('aviso-capacidad');
    const texto = avisoDeCapacidad($('personas-reserva').value.trim(), mesaElegida());
    aviso.textContent = texto && `${texto}. Se puede guardar igual, juntando sillas.`;
    aviso.hidden = !texto;
}

// «Piso» filtra las mesas que ofrece «Mesa». La elegida se conserva si sigue en la lista
function pintarMesas(elegida = Number($('mesa-select-form').value)) {
    const pisoId = Number($('piso-select').value) || null;
    const opciones = opcionesDeMesa(TODAS_LAS_MESAS, TODOS_LOS_PISOS, MESA_DE_LA_RESERVA, pisoId);
    $('mesa-select-form').replaceChildren(
        new Option('Elige una mesa', ''),
        ...opciones.map(({ id, texto }) => new Option(texto, id))
    );
    $('mesa-select-form').value = opciones.some((o) => o.id === elegida) ? elegida : '';
    revisarCapacidad();
}

async function leerJSON(url) {
    const res = await authFetch(url);
    if (!res.ok) throw new Error(`GET ${url}: ${res.status}`);
    return res.json();
}

const abrirModalReserva = async (idReserva = null) => {
    ID_RESERVA_EDICION = idReserva;
    $('reserva-modal-titulo').textContent = idReserva ? 'Editar reserva' : 'Nueva reserva';
    const guardar = $('btn-guardar-reserva');
    guardar.disabled = true;
    mostrarError('reserva-error-msg');
    ocultarResultados();

    $('cliente-search').value = '';
    $('cliente-select-id').value = '';
    $('personas-reserva').value = '';
    $('fecha-reserva').value = fechaLocalISO();
    $('hora-reserva').value = '19:00';
    TODAS_LAS_MESAS = [];
    TODOS_LOS_PISOS = [];
    MESA_DE_LA_RESERVA = null;
    $('piso-select').replaceChildren(new Option('Todos', ''));
    pintarMesas();

    const dialogo = $('reserva-modal');
    // Si la lista se volvió a pintar mientras estaba abierta, el foco vuelve al botón nuevo de la misma reserva
    dialogo.onclose = () => idReserva && $(`reserva-editar-${idReserva}`)?.focus();
    dialogo.showModal();

    try {
        const [clientes, pisos, mesas, reserva] = await Promise.all([
            leerJSON('/clientes'),
            leerJSON('/pisos'),
            leerJSON('/mesas'),
            idReserva ? leerJSON(`/reservas/${idReserva}`) : null
        ]);
        // Mientras respondía se pudo cerrar y abrir otra
        if (ID_RESERVA_EDICION !== idReserva) return;
        TODOS_LOS_CLIENTES = clientes;
        TODAS_LAS_MESAS = mesas;
        TODOS_LOS_PISOS = pisos;
        MESA_DE_LA_RESERVA = reserva?.mesa_id ?? null;

        for (const { id, texto } of opcionesDePiso(mesas, pisos, MESA_DE_LA_RESERVA)) {
            $('piso-select').add(new Option(texto, id));
        }
        $('piso-select').value = mesas.find((m) => m.id === MESA_DE_LA_RESERVA)?.piso_id ?? '';
        pintarMesas(MESA_DE_LA_RESERVA);
        if (reserva) {
            if (reserva.Cliente) {
                $('cliente-search').value = textoDeClienteElegido(reserva.Cliente);
                $('cliente-select-id').value = reserva.cliente_id;
            }
            $('fecha-reserva').value = fechaLocalISO(reserva.hora);
            $('hora-reserva').value = horaLocal(reserva.hora);
            $('personas-reserva').value = reserva.cantidad_personas ?? '';
        }
        revisarCapacidad();
        guardar.disabled = false;
    } catch (error) {
        console.error(error);
        mostrarError('reserva-error-msg', 'No se pudieron cargar los datos. Cierra la ventana y vuelve a intentarlo.');
    }
};

const abrirModalCliente = () => {
    $('new-nombre').value = '';
    $('new-ci').value = '';
    $('new-telf').value = '';
    mostrarError('cliente-error-msg');
    ocultarResultados();
    // Se abre encima de la reserva, que conserva lo escrito
    $('cliente-modal').showModal();
};

async function manejarGuardarReserva() {
    const payload = {
        cliente_id: $('cliente-select-id').value,
        mesa_id: $('mesa-select-form').value,
        hora: `${$('fecha-reserva').value}T${$('hora-reserva').value}:00`,
        // Vacío = sin dato (RF-25: se pide siempre, pero es opcional)
        cantidad_personas: $('personas-reserva').value.trim()
    };

    if (!payload.cliente_id || !payload.mesa_id || !$('fecha-reserva').value || !$('hora-reserva').value) {
        return mostrarError('reserva-error-msg', 'Cliente, mesa, fecha y hora son obligatorios.');
    }
    if (payload.cantidad_personas !== '' && !/^[1-9]\d*$/.test(payload.cantidad_personas)) {
        return mostrarError('reserva-error-msg', 'La cantidad de personas tiene que ser un número entero mayor a 0.');
    }

    const method = ID_RESERVA_EDICION ? 'PUT' : 'POST';
    const url = ID_RESERVA_EDICION ? `/reservas/${ID_RESERVA_EDICION}` : '/reservas';
    const guardada = await enviar($('btn-guardar-reserva'), 'reserva-error-msg', url, {
        method,
        body: JSON.stringify(payload)
    });
    if (!guardada) return;

    $('reserva-modal').close();
    mostrarNotificacion('¡Éxito!', guardada.aviso ? `Reserva guardada. ${guardada.aviso}` : 'Reserva guardada.', false);
    await actualizarSoloDatosReservas();
}

async function manejarGuardarClienteRapido() {
    const payload = {
        nombre: $('new-nombre').value.trim(),
        ci: $('new-ci').value.trim(),
        telefono: $('new-telf').value.trim()
    };

    if (!payload.nombre) return mostrarError('cliente-error-msg', 'El nombre completo es obligatorio.');

    const nuevo = await enviar($('btn-guardar-cliente-modal'), 'cliente-error-msg', '/clientes', {
        method: 'POST',
        body: JSON.stringify(payload)
    });
    if (!nuevo) return;

    $('cliente-modal').close();
    TODOS_LOS_CLIENTES.push(nuevo);
    seleccionarCliente(nuevo);
}

export const cargarReservasPage = () => {
    cargarHTML('../html/reservar.html', () => {
        initReservas();

        iniciarAutoRefresco(actualizarSoloDatosReservas, 30);
    });
};

// Sin los tiempos la lista sale igual, pero no dice si la mesa está apartada ni hasta cuándo se espera
const pedirTiempos = async () => {
    try {
        return leerTiempos(await leerJSON('/configuracion'));
    } catch (error) {
        console.error(error);
        return null;
    }
};

const actualizarSoloDatosReservas = async () => {
    const tbody = $('reserva-tbody');
    if (!tbody) return;
    try {
        const [res, tiempos] = await Promise.all([authFetch('/reservas'), pedirTiempos()]);
        if (!res.ok) return mostrarAvisoEnTabla(tbody, 'Error al obtener reservas.');
        reservasEnPantalla = await res.json();
        ahora = new Date(res.headers.get('Date') ?? Date.now());
        renderizarReservas(tbody, tiempos);
    } catch (e) {
        console.error('Error al actualizar las reservas:', e);
        mostrarAvisoEnTabla(tbody, 'Error de conexión.');
    }
};

// Un fallo del refresco automático no borra la lista que ya se ve
function mostrarAvisoEnTabla(tbody, texto) {
    if (tbody.querySelector('[data-label]')) return;
    tbody.innerHTML = `<tr><td colspan="5" class="texto-centrado p-30">${escaparHTML(texto)}</td></tr>`;
}

// Las ventanas viven en index.html y esta vista se vuelve a cargar cada vez: por eso on* y no addEventListener
const prepararVentanas = () => {
    preparar('reserva-modal');
    preparar('cliente-modal');
    preparar('settings-reserva-modal');
    preparar('cancelar-reserva-modal');

    $('cliente-search').oninput = (e) => {
        // Lo escrito ya no es el cliente elegido antes
        $('cliente-select-id').value = '';
        filtrarClientes(e.target.value);
    };
    $('cliente-options-results').onclick = (e) => {
        const id = Number(e.target.closest('[data-id]')?.dataset.id);
        const cliente = TODOS_LOS_CLIENTES.find((c) => c.id === id);
        if (cliente) seleccionarCliente(cliente);
    };
    $('reserva-form').onclick = (e) => {
        if (!e.target.closest('.searchable-select-container')) ocultarResultados();
    };
    $('reserva-form').onsubmit = (e) => {
        e.preventDefault();
        manejarGuardarReserva();
    };
    $('btn-crear-cliente-reserva').onclick = abrirModalCliente;
    // #40: el aviso de capacidad se actualiza al cambiar la mesa o la cantidad de personas
    $('mesa-select-form').onchange = revisarCapacidad;
    $('piso-select').onchange = () => pintarMesas();
    $('personas-reserva').oninput = () => {
        mostrarError('reserva-error-msg');
        revisarCapacidad();
    };
    $('cliente-form').onsubmit = (e) => {
        e.preventDefault();
        manejarGuardarClienteRapido();
    };
    $('tiempos-form').onsubmit = (e) => {
        e.preventDefault();
        manejarGuardarSettings();
    };
};

const initReservas = async () => {
    const tbody = $('reserva-tbody');
    if (!tbody) {
        console.error('No se encontró el elemento #reserva-tbody');
        return;
    }

    prepararVentanas();
    $('btn-abrir-settings').onclick = abrirModalSettings;
    $('btn-nueva-reserva').onclick = () => abrirModalReserva();
    tbody.onclick = (e) => {
        const boton = e.target.closest('button[data-accion]');
        if (!boton) return;
        const reserva = reservasEnPantalla.find((r) => r.id === Number(boton.dataset.id));
        if (boton.dataset.accion === 'editar') abrirModalReserva(reserva.id);
        else prepararCancelacion(reserva);
    };

    mostrarAvisoEnTabla(tbody, 'Cargando dragones...');
    await actualizarSoloDatosReservas();
};

function filaHTML({ id, cuando, aviso, cliente, mesa, personas, capacidad }) {
    const avisoHTML = aviso
        ? `<span class="reserva-aviso reserva-aviso-${escaparHTML(aviso.tipo)}">${escaparHTML(aviso.texto)}</span>`
        : '';
    const telefonoHTML = cliente.telefono ? `<span class="client-phone">${escaparHTML(cliente.telefono)}</span>` : '';
    const capacidadHTML = capacidad
        ? `<span class="reserva-aviso reserva-aviso-espera">${escaparHTML(capacidad)}</span>`
        : '';
    const personasHTML = personas === null ? '<span class="color-secundario">—</span>' : escaparHTML(personas);
    return `
        <td data-label="Cuándo"><div class="reserva-celda"><strong>${escaparHTML(cuando)}</strong>${avisoHTML}</div></td>
        <td data-label="Cliente"><div class="reserva-celda"><span class="client-name">${escaparHTML(cliente.nombre)}</span>${telefonoHTML}</div></td>
        <td data-label="Mesa">${escaparHTML(mesa)}</td>
        <td data-label="Personas"><div class="reserva-celda"><span>${personasHTML}</span>${capacidadHTML}</div></td>
        <td data-label="Acciones">
            <div class="reserva-acciones">
                <button type="button" class="btn-secondary" id="reserva-editar-${Number(id)}" data-accion="editar" data-id="${Number(id)}">Editar</button>
                <button type="button" class="boton-plano reserva-cancelar" id="reserva-cancelar-${Number(id)}" data-accion="cancelar" data-id="${Number(id)}" aria-label="${escaparHTML(`Cancelar la reserva de ${cliente.nombre}`)}">Cancelar</button>
            </div>
        </td>
    `;
}

function renderizarReservas(tbody, tiempos) {
    if (reservasEnPantalla.length === 0) {
        tbody.innerHTML = '<tr><td colspan="5" class="texto-centrado p-30">No hay reservas programadas.</td></tr>';
        return;
    }

    // El refresco automático vuelve a pintar las filas: con teclado no se debe perder el botón elegido
    const conFoco = tbody.contains(document.activeElement) ? document.activeElement.id : null;
    tbody.replaceChildren(
        ...filasDeReservas(reservasEnPantalla, tiempos, ahora).map((fila) => {
            const tr = document.createElement('tr');
            tr.classList.toggle('dia-nuevo', fila.diaNuevo);
            tr.innerHTML = filaHTML(fila);
            return tr;
        })
    );
    if (conFoco) $(conFoco)?.focus();
}

const camposDeTiempo = () => [...$('tiempos-form').querySelectorAll('[data-clave]')];

const abrirModalSettings = async () => {
    const guardar = $('btn-save-settings');
    guardar.disabled = true;
    mostrarError('tiempos-error');
    for (const campo of camposDeTiempo()) {
        campo.value = '';
        campo.disabled = true;
    }
    $('settings-reserva-modal').showModal();

    const tiempos = await pedirTiempos();
    if (!tiempos) {
        return mostrarError(
            'tiempos-error',
            'No se pudieron leer los tiempos. Cierra la ventana y vuelve a intentarlo.'
        );
    }
    for (const campo of camposDeTiempo()) {
        campo.value = tiempos[campo.dataset.clave];
        campo.disabled = false;
    }
    guardar.disabled = false;
};

async function manejarGuardarSettings() {
    const configuraciones = camposDeTiempo().map((campo) => ({
        clave: campo.dataset.clave,
        valor: campo.value.trim()
    }));
    const guardado = await enviar($('btn-save-settings'), 'tiempos-error', '/configuracion', {
        method: 'PUT',
        body: JSON.stringify({ configuraciones }),
        traducir: (mensaje) => {
            const preguntas = camposDeTiempo().map((campo) => [
                campo.dataset.clave,
                campo.labels[0].textContent.trim()
            ]);
            return errorDeTiempos(mensaje, Object.fromEntries(preguntas));
        }
    });
    if (!guardado) return;

    $('settings-reserva-modal').close();
    mostrarNotificacion('¡Éxito!', 'Tiempos actualizados.', false);
    await actualizarSoloDatosReservas();
}

const prepararCancelacion = (reserva) => {
    const { titulo, texto } = textoCancelar(reserva, ahora);
    $('cancelar-reserva-titulo').textContent = titulo;
    $('cancelar-reserva-texto').textContent = texto;
    mostrarError('cancelar-reserva-error');

    const dialogo = $('cancelar-reserva-modal');
    dialogo.onclose = () => $(`reserva-cancelar-${reserva.id}`)?.focus();
    $('cancelar-reserva-form').onsubmit = async (e) => {
        e.preventDefault();
        const cancelada = await enviar(
            $('btn-confirmar-cancelacion'),
            'cancelar-reserva-error',
            `/reservas/${reserva.id}`,
            {
                method: 'DELETE'
            }
        );
        if (!cancelada) return;
        dialogo.close();
        await actualizarSoloDatosReservas();
    };
    dialogo.showModal();
};
