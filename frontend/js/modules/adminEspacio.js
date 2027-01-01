import { authFetch } from '../api.js';
import { trabajando, numeroDeMesa } from '../utils.js';
import {
    cuerpoDeLaMesa,
    cuerpoDelPiso,
    filtrarEspacios,
    mesasActivasDelPiso,
    pisosParaElegir,
    problemaDeLaMesa,
    problemaDelPiso,
    textoCapacidad
} from '../espacioTextos.js';
import { prepararDialogo } from './dialogo.js';

const SIN_CONEXION = 'Revisa la conexión a internet y vuelve a intentar.';

let allPisos = [];
let allMesas = [];
let currentTypeFilter = 'mesa';
let cargado = false;
let EDIT_ID = null;
let ITEM_PARA_TOGGLE = null;

const porId = (id) => document.getElementById(id);
// Mientras algo se está guardando no se envía dos veces ni se cierra la ventana
const guardando = (dialogo) => dialogo.querySelector('[aria-busy="true"]') !== null;

export const initAdminEspacio = async () => {
    allPisos = [];
    allMesas = [];
    currentTypeFilter = 'mesa';
    cargado = false;
    setupEventListeners();
    await loadData();
};

const setupEventListeners = () => {
    const pestanias = document.querySelectorAll('.js-type .filter-opt');
    pestanias.forEach((opt) => {
        opt.onclick = () => {
            pestanias.forEach((o) => {
                o.classList.toggle('active', o === opt);
                o.setAttribute('aria-pressed', String(o === opt));
            });
            currentTypeFilter = opt.dataset.type;
            renderTabla();
        };
    });

    porId('espacio-estado-filtro').onchange = renderTabla;
    porId('admin-search-input').oninput = renderTabla;
    porId('espacio-reintentar').onclick = loadData;
    porId('btn-nuevo-piso').onclick = () => openPisoModal();
    porId('btn-nueva-mesa').onclick = () => openMesaModal();
    porId('btn-mesa-agregar-piso').onclick = () => {
        porId('mesa-modal').close();
        openPisoModal();
    };

    for (const id of ['piso-modal', 'mesa-modal', 'espacio-estado-modal']) {
        const dialogo = porId(id);
        prepararDialogo(dialogo, { puedeCerrar: () => !guardando(dialogo) });
    }

    porId('piso-form').onsubmit = (e) => {
        e.preventDefault();
        handleSavePiso();
    };
    porId('mesa-form').onsubmit = (e) => {
        e.preventDefault();
        handleSaveMesa();
    };
    porId('btn-status-confirm').onclick = handleConfirmToggle;
};

// Lo que se dice en lugar de la tabla, o encima de ella si ya había datos
const avisar = (texto, { reintentar = false } = {}) => {
    const estado = porId('espacio-estado-texto');
    if (!estado) return;
    estado.textContent = texto;
    estado.classList.toggle('error-descuentos', reintentar);
    porId('espacio-reintentar').hidden = !reintentar;
};

const loadData = async () => {
    try {
        const respuestas = await Promise.all([authFetch('/pisos'), authFetch('/mesas')]);
        const fallida = respuestas.find((res) => !res.ok);
        if (fallida) {
            const err = await fallida.json().catch(() => ({}));
            avisar(`No se pudieron cargar los pisos y las mesas. ${err.message ?? ''}`, { reintentar: true });
            return;
        }
        [allPisos, allMesas] = await Promise.all(respuestas.map((res) => res.json()));
        cargado = true;
        renderTabla();
    } catch {
        avisar(`No se pudieron cargar los pisos y las mesas. ${SIN_CONEXION}`, { reintentar: true });
    }
};

const celda = (etiqueta, texto, clase = '') => {
    const td = document.createElement('td');
    td.dataset.label = etiqueta;
    td.className = clase;
    td.textContent = texto;
    return td;
};

const boton = (texto, clase, nombre, alTocar) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = clase;
    b.textContent = texto;
    b.setAttribute('aria-label', `${texto}: ${nombre}`);
    b.onclick = alTocar;
    return b;
};

const fila = (item, tipo) => {
    const activo = item.activo !== false;
    // La mesa se escribe por su número (#521): el piso tiene su propia columna
    const titulo = tipo === 'mesa' ? numeroDeMesa(item) : item.nombre;
    const nombre = celda(tipo === 'mesa' ? 'Mesa' : 'Piso', titulo, 'clave');
    // Con "Mostrar: Todos" hay que distinguir lo desactivado
    if (!activo) {
        const marca = document.createElement('small');
        marca.className = 'espacio-desactivado';
        marca.textContent = tipo === 'mesa' ? 'Desactivada' : 'Desactivado';
        nombre.append(' ', marca);
    }

    const datos =
        tipo === 'mesa'
            ? [celda('Piso', item.Piso?.nombre ?? 'Sin piso'), celda('Capacidad', textoCapacidad(item))]
            : [celda('Nivel', item.numero ?? ''), celda('Mesas', mesasActivasDelPiso(allMesas, item.id))];

    const acciones = celda('Acciones', '', 'espacio-acciones');
    const editar = boton('Editar', 'btn-fila', titulo, () =>
        tipo === 'mesa' ? openMesaModal(item) : openPisoModal(item)
    );
    const cambiar = boton(
        activo ? 'Desactivar' : 'Activar',
        activo ? 'btn-fila-texto peligro' : 'btn-fila-texto',
        titulo,
        () => openStatusModal(item, tipo)
    );
    editar.dataset.focoClave = `${tipo}-editar-${item.id}`;
    cambiar.dataset.focoClave = `${tipo}-estado-${item.id}`;
    acciones.append(editar, cambiar);

    const tr = document.createElement('tr');
    tr.append(nombre, ...datos, acciones);
    return tr;
};

const renderTabla = () => {
    // Antes de la primera carga no hay nada que filtrar: queda "Cargando…" o el error
    if (!cargado || !porId('mesas-filas')) return;

    const esMesa = currentTypeFilter === 'mesa';
    const busqueda = porId('admin-search-input').value;
    const visibles = filtrarEspacios(esMesa ? allMesas : allPisos, {
        estado: porId('espacio-estado-filtro').value,
        busqueda
    });

    porId(esMesa ? 'mesas-filas' : 'pisos-filas').replaceChildren(
        ...visibles.map((item) => fila(item, currentTypeFilter))
    );
    porId('mesas-contenedor').hidden = !esMesa || visibles.length === 0;
    porId('pisos-contenedor').hidden = esMesa || visibles.length === 0;

    const sinNada = esMesa ? 'No hay mesas para mostrar.' : 'No hay pisos para mostrar.';
    const sinCoincidencias = esMesa
        ? 'Ninguna mesa coincide con la búsqueda.'
        : 'Ningún piso coincide con la búsqueda.';
    const vacio = busqueda.trim() ? sinCoincidencias : sinNada;
    avisar(visibles.length === 0 ? vacio : '');
};

const openPisoModal = (piso = null) => {
    EDIT_ID = piso ? piso.id : null;

    porId('form-piso-title').textContent = piso ? 'Editar piso' : 'Agregar piso';
    porId('piso-nombre').value = piso ? piso.nombre : '';
    porId('piso-numero').value = piso?.numero ?? '';
    porId('piso-activo').value = String(piso?.activo !== false);
    porId('form-piso-error-msg').textContent = '';
    porId('piso-modal').showModal();
};

const openMesaModal = (mesa = null) => {
    EDIT_ID = mesa ? mesa.id : null;

    const pisos = pisosParaElegir(allPisos, mesa);
    const sinPiso = !mesa && pisos.length === 0;

    porId('form-mesa-title').textContent = mesa ? 'Editar mesa' : 'Agregar mesa';
    porId('mesa-sin-piso').hidden = !sinPiso;
    porId('btn-mesa-agregar-piso').hidden = !sinPiso;
    porId('mesa-campos').hidden = sinPiso;
    porId('btn-guardar-mesa').hidden = sinPiso;

    porId('mesa-nombre').value = mesa ? mesa.nombre : '';
    porId('mesa-numero').value = mesa ? mesa.numero : '';
    porId('mesa-activo').value = String(mesa?.activo !== false);
    porId('mesa-cap-min').value = mesa ? (mesa.cantidadMinima ?? '') : '1';
    porId('mesa-cap-max').value = mesa ? mesa.cantidadMaxima : '4';
    porId('form-mesa-error-msg').textContent = '';

    const elegir = new Option('Elige un piso', '');
    elegir.disabled = true;
    porId('mesa-piso-id').replaceChildren(elegir, ...pisos.map((p) => new Option(p.nombre, p.id)));
    porId('mesa-piso-id').value = mesa ? (mesa.piso_id ?? '') : (pisos[0]?.id ?? '');

    porId('mesa-modal').showModal();
};

// Envía un cambio. Devuelve true si se guardó; si no, escribe por qué en `errorEl`
const enviar = async (url, method, data, errorEl) => {
    try {
        const res = await authFetch(url, { method, body: JSON.stringify(data) });
        if (res.ok) return true;
        const err = await res.json().catch(() => ({}));
        errorEl.textContent = err.message || 'No se pudo guardar.';
    } catch {
        errorEl.textContent = `No se pudo guardar. ${SIN_CONEXION}`;
    }
    return false;
};

const guardar = async ({ dialogo, idBoton, url, method, data, errorEl }) => {
    const guardado = await trabajando(porId(idBoton), () => enviar(url, method, data, errorEl));
    if (guardado) {
        dialogo.close();
        await loadData();
    }
};

const handleSavePiso = async () => {
    const dialogo = porId('piso-modal');
    if (guardando(dialogo)) return;

    const errorEl = porId('form-piso-error-msg');
    const nombre = porId('piso-nombre').value;
    const numero = porId('piso-numero').value;
    errorEl.textContent = problemaDelPiso({ nombre, numero });
    if (errorEl.textContent) return;

    await guardar({
        dialogo,
        idBoton: 'btn-guardar-piso',
        url: EDIT_ID ? `/pisos/${EDIT_ID}` : '/pisos',
        method: EDIT_ID ? 'PUT' : 'POST',
        data: cuerpoDelPiso({ nombre, numero, activo: porId('piso-activo').value === 'true' }),
        errorEl
    });
};

const handleSaveMesa = async () => {
    const dialogo = porId('mesa-modal');
    if (guardando(dialogo) || porId('mesa-campos').hidden) return;

    const errorEl = porId('form-mesa-error-msg');
    const nombre = porId('mesa-nombre').value;
    const numero = porId('mesa-numero').value;
    const piso = porId('mesa-piso-id').value;
    const minimo = porId('mesa-cap-min').value;
    const maximo = porId('mesa-cap-max').value;
    errorEl.textContent = problemaDeLaMesa({ nombre, numero, piso, minimo, maximo });
    if (errorEl.textContent) return;

    await guardar({
        dialogo,
        idBoton: 'btn-guardar-mesa',
        url: EDIT_ID ? `/mesas/${EDIT_ID}` : '/mesas',
        method: EDIT_ID ? 'PUT' : 'POST',
        data: cuerpoDeLaMesa({ nombre, numero, piso, minimo, maximo, activo: porId('mesa-activo').value === 'true' }),
        errorEl
    });
};

const AL_DESACTIVAR = {
    mesa: 'Deja de salir en Mesas y en Reservas. No se borra.',
    piso: 'Deja de salir en la caja y en el celular. No se borra.'
};
// ⚠ El diseño solo dibuja el texto de desactivar; este es una propuesta
const AL_ACTIVAR = {
    mesa: 'Vuelve a salir en Mesas y en Reservas.',
    piso: 'Vuelve a salir en la caja y en el celular.'
};

const openStatusModal = (item, tipo) => {
    ITEM_PARA_TOGGLE = { id: item.id, tipo, activo: item.activo !== false };
    const accion = ITEM_PARA_TOGGLE.activo ? 'Desactivar' : 'Activar';

    porId('espacio-estado-titulo').textContent = `${accion} ${item.nombre}`;
    porId('espacio-estado-mensaje').textContent = (ITEM_PARA_TOGGLE.activo ? AL_DESACTIVAR : AL_ACTIVAR)[tipo];
    porId('status-modal-error').textContent = '';
    porId('btn-status-confirm').textContent = accion;
    porId('espacio-estado-modal').showModal();
};

const handleConfirmToggle = async () => {
    const dialogo = porId('espacio-estado-modal');
    if (guardando(dialogo)) return;

    const errorEl = porId('status-modal-error');
    errorEl.textContent = '';
    const { id, tipo, activo } = ITEM_PARA_TOGGLE;
    // #48: el 409 explica por qué no (orden abierta, reservas, mesas activas, piso apagado)
    await guardar({
        dialogo,
        idBoton: 'btn-status-confirm',
        url: `/${tipo}s/${id}`,
        method: 'PUT',
        data: { activo: !activo },
        errorEl
    });
};
