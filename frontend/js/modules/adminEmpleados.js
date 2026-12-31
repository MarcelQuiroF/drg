import { authFetch } from '../api.js';
import { nombreRol, trabajando } from '../utils.js';
import {
    filtrarEmpleados,
    horaSinSegundos,
    lineasDelHorario,
    problemaDelHorario,
    textoDeContraseniaCorta,
    textoDeLoQueFalta
} from '../empleadoTextos.js';
import { prepararDialogo } from './dialogo.js';

const SIN_CONEXION = 'Revisa la conexión a internet y vuelve a intentar.';

let allEmployees = [];
let localSchedules = [];
let agendaEditada = false;
let EDIT_ID = null;
let ITEM_PARA_TOGGLE = null;

const porId = (id) => document.getElementById(id);
// Mientras algo se está guardando no se envía dos veces ni se cierra la ventana
const guardando = (dialogo) => dialogo.querySelector('[aria-busy="true"]') !== null;

export const initAdminEmpleados = async () => {
    allEmployees = [];
    setupEventListeners();
    await loadEmployees();
};

const setupEventListeners = () => {
    porId('empleados-estado-filtro').onchange = renderEmployees;
    porId('empleados-dia-filtro').onchange = renderEmployees;
    porId('admin-search-input').oninput = renderEmployees;
    porId('empleados-reintentar').onclick = loadEmployees;
    porId('btn-nuevo-empleado').onclick = () => openEmployeeModal();
    porId('btn-abrir-horarios').onclick = openScheduleModal;

    for (const id of ['employee-modal', 'schedule-modal', 'empleado-estado-modal']) {
        const dialogo = porId(id);
        prepararDialogo(dialogo, { puedeCerrar: () => !guardando(dialogo) });
    }

    porId('employee-form').onsubmit = (e) => {
        e.preventDefault();
        handleSaveEmployee();
    };
    porId('schedule-form').onsubmit = (e) => {
        e.preventDefault();
        saveScheduleState();
    };
    porId('btn-status-confirm').onclick = handleConfirmToggle;

    document.querySelectorAll('.horario-semana tbody tr').forEach((row) => {
        row.querySelector('.chk-day').onchange = () => mostrarHoras(row);
    });
};

// Lo que se dice en lugar de la tabla, o encima de ella si ya había datos
const avisar = (texto, { reintentar = false } = {}) => {
    const estado = porId('empleados-estado-texto');
    if (!estado) return;
    estado.textContent = texto;
    estado.classList.toggle('error-descuentos', reintentar);
    porId('empleados-reintentar').hidden = !reintentar;
};

const loadEmployees = async () => {
    try {
        const res = await authFetch('/empleados');
        if (!res.ok) {
            const err = await res.json().catch(() => ({}));
            avisar(`No se pudo cargar la lista de empleados. ${err.message ?? ''}`, { reintentar: true });
            return;
        }
        allEmployees = await res.json();
        renderEmployees();
    } catch {
        avisar(`No se pudo cargar la lista de empleados. ${SIN_CONEXION}`, { reintentar: true });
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

const renderEmployees = () => {
    const filas = porId('empleados-filas');
    if (!filas) return;

    const filtered = filtrarEmpleados(allEmployees, {
        estado: porId('empleados-estado-filtro').value,
        dia: porId('empleados-dia-filtro').value,
        busqueda: porId('admin-search-input').value
    });

    filas.replaceChildren(
        ...filtered.map((emp) => {
            const nombre = celda('Nombre', emp.nombre, 'clave');
            // Con "Mostrar: Todos" hay que distinguir a quien está desactivado
            if (!emp.activo) {
                const marca = document.createElement('small');
                marca.className = 'empleado-desactivado';
                marca.textContent = 'Desactivado';
                nombre.append(' ', marca);
            }
            const acciones = celda('Acciones', '', 'empleados-acciones');
            const editar = boton('Editar', 'btn-fila', emp.nombre, () => openEmployeeModal(emp));
            const cambiar = boton(
                emp.activo ? 'Desactivar' : 'Activar',
                emp.activo ? 'btn-fila-texto peligro' : 'btn-fila-texto',
                emp.nombre,
                () => openStatusModal(emp)
            );
            editar.dataset.focoClave = `empleado-editar-${emp.id}`;
            cambiar.dataset.focoClave = `empleado-estado-${emp.id}`;
            acciones.append(editar, cambiar);

            const tr = document.createElement('tr');
            tr.append(nombre, celda('Rol', nombreRol(emp.rol)), celda('CI', emp.ci), acciones);
            return tr;
        })
    );

    porId('empleados-contenedor').hidden = filtered.length === 0;
    avisar(filtered.length === 0 ? 'Nadie coincide con la búsqueda.' : '');
};

const openEmployeeModal = (emp = null) => {
    EDIT_ID = emp ? emp.id : null;
    agendaEditada = false;
    localSchedules = emp
        ? (emp.Horarios || []).map((h) => ({
              dia: h.dia,
              hora_entrada: horaSinSegundos(h.hora_entrada),
              hora_salida: horaSinSegundos(h.hora_salida)
          }))
        : [];

    porId('form-title').textContent = emp ? 'Editar empleado' : 'Agregar empleado';
    porId('emp-nombre').value = emp ? emp.nombre : '';
    porId('emp-ci').value = emp ? emp.ci : '';
    porId('emp-telefono').value = emp?.telefono ?? '';
    porId('emp-correo').value = emp?.correo ?? '';
    porId('emp-contrasenia').value = '';
    porId('emp-rol').value = emp ? emp.rol : 'MESERO';
    porId('emp-autoriza').value = String(emp?.autoriza_asistencias ?? '');
    porId('pass-help-text').hidden = !emp;
    porId('form-error-msg').textContent = '';

    renderScheduleSummary();
    porId('employee-modal').showModal();
    porId('employee-modal').querySelector('.ventana-cuerpo').scrollTop = 0;
};

const renderScheduleSummary = () => {
    porId('emp-horario').replaceChildren(
        ...lineasDelHorario(localSchedules).map((linea) => {
            const li = document.createElement('li');
            li.textContent = linea;
            return li;
        })
    );
    porId('emp-sin-horario').hidden = localSchedules.length > 0;
    porId('texto-abrir-horarios').textContent = localSchedules.length > 0 ? 'Cambiar horario' : 'Poner horario';
};

// Un día marcado muestra sus dos horas; sin marcar dice "No trabaja"
const mostrarHoras = (row) => {
    const trabaja = row.querySelector('.chk-day').checked;
    row.querySelector('.horario-libre').hidden = trabaja;
    row.querySelectorAll('input[type="time"]').forEach((campo) => {
        campo.hidden = !trabaja;
        campo.removeAttribute('aria-invalid');
    });
};

const openScheduleModal = () => {
    document.querySelectorAll('.horario-semana tbody tr').forEach((row) => {
        const saved = localSchedules.find((h) => h.dia === row.dataset.day);
        row.querySelector('.chk-day').checked = Boolean(saved);
        const entrada = row.querySelector('.entrada');
        const salida = row.querySelector('.salida');
        // Solo la fila que ya tiene segundos admite segundos: sin step, el navegador la marca inválida
        for (const [campo, valor] of [
            [entrada, saved?.hora_entrada ?? '16:00'],
            [salida, saved?.hora_salida ?? '']
        ]) {
            if (valor.length > 5) campo.step = '1';
            else campo.removeAttribute('step');
            campo.value = valor;
        }
        mostrarHoras(row);
    });

    porId('schedule-error-msg').textContent = '';
    porId('schedule-modal').showModal();
};

const saveScheduleState = () => {
    const marcadas = [...document.querySelectorAll('.horario-semana tbody tr')].filter(
        (row) => row.querySelector('.chk-day').checked
    );
    const filas = marcadas.map((row) => ({
        dia: row.dataset.day,
        entrada: row.querySelector('.entrada').value,
        salida: row.querySelector('.salida').value
    }));

    marcadas.forEach((row) => row.querySelectorAll('[aria-invalid]').forEach((c) => c.removeAttribute('aria-invalid')));
    const problema = problemaDelHorario(filas);
    porId('schedule-error-msg').textContent = problema?.mensaje ?? '';
    if (problema) {
        const campo = marcadas.find((row) => row.dataset.day === problema.dia).querySelector(`.${problema.campo}`);
        campo.setAttribute('aria-invalid', 'true');
        campo.focus();
        return;
    }

    agendaEditada = true;
    localSchedules = filas.map((f) => ({ dia: f.dia, hora_entrada: f.entrada, hora_salida: f.salida }));
    renderScheduleSummary();
    porId('schedule-modal').close();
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

const handleSaveEmployee = async () => {
    const dialogo = porId('employee-modal');
    if (guardando(dialogo)) return;

    const errorEl = porId('form-error-msg');
    const nombre = porId('emp-nombre').value;
    const ci = porId('emp-ci').value;
    const telefono = porId('emp-telefono').value;
    const contrasenia = porId('emp-contrasenia').value;
    const correo = porId('emp-correo').value;

    errorEl.textContent =
        textoDeLoQueFalta({ nombre, ci, telefono, contrasenia }, EDIT_ID !== null) ||
        textoDeContraseniaCorta(contrasenia);
    if (errorEl.textContent) return;

    const autoriza = porId('emp-autoriza').value;
    // Sin `activo`: el servidor crea al empleado activo y, al editar, solo cambia lo que recibe
    const data = {
        nombre,
        ci,
        telefono,
        rol: porId('emp-rol').value,
        // '' = según su rol (RF-43, ADR-017)
        autoriza_asistencias: autoriza === '' ? null : autoriza === 'true',
        correo: correo.trim() !== '' ? correo : null
    };

    // No reenviar agendas antiguas sin salida al editar solo los datos del empleado.
    if (agendaEditada) data.horarios = localSchedules;

    if (contrasenia.trim() !== '') data.contrasenia = contrasenia;

    const guardado = await trabajando(porId('btn-guardar'), () =>
        enviar(EDIT_ID ? `/empleados/${EDIT_ID}` : '/empleados', EDIT_ID ? 'PUT' : 'POST', data, errorEl)
    );
    if (guardado) {
        dialogo.close();
        await loadEmployees();
    }
};

const openStatusModal = (emp) => {
    ITEM_PARA_TOGGLE = emp;
    const accion = emp.activo ? 'Desactivar' : 'Activar';

    porId('empleado-estado-titulo').textContent = `${accion} a ${emp.nombre}`;
    porId('empleado-estado-mensaje').textContent = emp.activo
        ? 'No podrá entrar al sistema. Sus ventas y asistencias quedan guardadas.'
        : 'Podrá entrar otra vez con su CI y su contraseña.';
    porId('empleado-estado-error').textContent = '';
    porId('btn-status-confirm').textContent = accion;
    porId('empleado-estado-modal').showModal();
};

const handleConfirmToggle = async () => {
    const dialogo = porId('empleado-estado-modal');
    if (guardando(dialogo)) return;

    const errorEl = porId('empleado-estado-error');
    errorEl.textContent = '';
    // El 409 del último administrador activo (#109) llega aquí con su mensaje
    const guardado = await trabajando(porId('btn-status-confirm'), () =>
        enviar(`/empleados/${ITEM_PARA_TOGGLE.id}`, 'PUT', { activo: !ITEM_PARA_TOGGLE.activo }, errorEl)
    );
    if (guardado) {
        dialogo.close();
        await loadEmployees();
    }
};
