import { authFetch } from '../api.js';
import { mostrarNotificacion, escaparHTML, nombreRol } from '../utils.js';

// RF-73: el servidor exige lo mismo (utils/contrasenia.js); aquí solo se avisa antes de enviar
const LARGO_MINIMO_CONTRASENIA = 8;

let allEmployees = [];
let localSchedules = [];
let agendaEditada = false;
let currentStatusFilter = 'active';
let currentDayFilter = 'all';
let searchStr = '';
let EDIT_ID = null;
let ITEM_PARA_TOGGLE = null;

export const initAdminEmpleados = async () => {
    await loadEmployees();
    setupEventListeners();
};

const setupEventListeners = () => {
    document.querySelectorAll('.js-stats .filter-opt').forEach((opt) => {
        opt.onclick = () => {
            document.querySelectorAll('.js-stats .filter-opt').forEach((o) => o.classList.remove('active'));
            opt.classList.add('active');
            currentStatusFilter = opt.dataset.status;
            renderEmployees();
        };
    });

    const dayFilter = document.getElementById('filter-dia-semana');
    if (dayFilter) {
        dayFilter.onchange = (e) => {
            currentDayFilter = e.target.value;
            renderEmployees();
        };
    }

    const searchInput = document.getElementById('admin-search-input');
    if (searchInput) {
        searchInput.oninput = (e) => {
            searchStr = e.target.value.toLowerCase();
            renderEmployees();
        };
    }

    document.getElementById('btn-nuevo-empleado').onclick = () => openEmployeeModal();
    document.getElementById('close-modal').onclick = closeAllModals;
    document.getElementById('btn-cancelar').onclick = closeAllModals;
    document.getElementById('modal-overlay').onclick = closeAllModals;
    document.getElementById('close-status-modal').onclick = closeAllModals;
    document.getElementById('btn-guardar').onclick = handleSaveEmployee;
    document.getElementById('btn-status-confirm').onclick = handleConfirmToggle;

    document.getElementById('btn-abrir-horarios').onclick = openScheduleModal;
    document.getElementById('close-schedule-modal').onclick = closeScheduleModal;
    document.getElementById('btn-guardar-horarios').onclick = saveScheduleState;

    document.querySelectorAll('.schedule-row').forEach((row) => {
        const chk = row.querySelector('.chk-day');
        chk.onchange = () => {
            row.querySelectorAll('.time-input').forEach((campo) => {
                campo.disabled = !chk.checked;
            });
        };
    });
};

const loadEmployees = async () => {
    try {
        const res = await authFetch('/empleados');
        if (res.ok) {
            allEmployees = await res.json();
            renderEmployees();
        }
    } catch (e) {
        console.error('Error cargando empleados:', e);
    }
};

const renderEmployees = () => {
    const container = document.getElementById('admin-employees-container');
    const template = document.getElementById('template-employee-card');
    if (!container || !template) return;

    container.innerHTML = '';

    const filtered = allEmployees.filter((emp) => {
        const matchStatus =
            currentStatusFilter === 'all' || (currentStatusFilter === 'active' ? emp.activo : !emp.activo);
        const matchSearch = emp.nombre.toLowerCase().includes(searchStr) || emp.ci.includes(searchStr);

        let matchDay = true;
        const horarios = emp.Horarios || [];
        if (currentDayFilter === 'SIN_ASIGNAR') {
            matchDay = horarios.length === 0;
        } else if (currentDayFilter !== 'all') {
            matchDay = horarios.some((h) => h.dia === currentDayFilter);
        }

        return matchStatus && matchSearch && matchDay;
    });

    if (filtered.length === 0) {
        container.innerHTML = '<p class="admin-sin-resultados">No se encontraron empleados.</p>';
        return;
    }

    filtered.forEach((emp) => {
        const clon = template.content.cloneNode(true);
        const card = clon.querySelector('.contenedor-producto');

        card.classList.add(emp.activo ? 'activo' : 'inactivo');
        clon.querySelector('.prod-name').textContent = emp.nombre;
        clon.querySelector('.prod-cat').textContent = nombreRol(emp.rol);
        clon.querySelector('.employee-ci-text').textContent = `CI: ${emp.ci}`;

        const btnToggle = clon.querySelector('.btn-toggle-status');
        if (btnToggle) {
            btnToggle.textContent = emp.activo ? 'Anular' : 'Activar';
            btnToggle.onclick = (e) => {
                e.stopPropagation();
                openStatusModal(emp);
            };
        }

        clon.querySelector('.btn-edit-float').onclick = (e) => {
            e.stopPropagation();
            openEmployeeModal(emp);
        };

        container.appendChild(clon);
    });
};

const openEmployeeModal = (emp = null) => {
    EDIT_ID = emp ? emp.id : null;
    agendaEditada = false;
    localSchedules = emp
        ? (emp.Horarios || []).map((h) => ({
              dia: h.dia,
              hora_entrada: h.hora_entrada.replace(/^(\d\d:\d\d):00$/, '$1'),
              hora_salida: h.hora_salida?.replace(/^(\d\d:\d\d):00$/, '$1') ?? ''
          }))
        : [];

    const setVal = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.value = val;
    };

    document.getElementById('form-title').textContent = emp ? 'Editar empleado' : 'Nuevo empleado';
    setVal('emp-nombre', emp ? emp.nombre : '');
    setVal('emp-ci', emp ? emp.ci : '');
    setVal('emp-telefono', emp ? emp.telefono : '');
    setVal('emp-correo', emp ? emp.correo || '' : '');
    setVal('emp-contrasenia', '');
    setVal('emp-rol', emp ? emp.rol : 'MESERO');
    setVal('emp-autoriza', String(emp?.autoriza_asistencias ?? ''));
    setVal('emp-activo', emp ? emp.activo.toString() : 'true');

    document.getElementById('pass-help-text').style.display = emp ? 'block' : 'none';
    document.getElementById('form-error-msg').className = 'error-text-hidden';

    renderScheduleTags();

    document.getElementById('modal-overlay').className = 'modal-overlay-visible';
    document.getElementById('employee-modal').className = 'custom-modal-visible';
};

const renderScheduleTags = () => {
    const container = document.getElementById('employee-schedule-tags');
    if (!container) return;

    if (localSchedules.length === 0) {
        container.innerHTML = '<span class="sin-horarios">Sin horarios asignados</span>';
        return;
    }

    container.innerHTML = localSchedules
        .map(
            (h) => `
        <span class="tag">
            <span><strong>${escaparHTML(h.dia)}</strong> ${escaparHTML(h.hora_entrada)} – ${escaparHTML(h.hora_salida || 'sin salida')}</span>
        </span>
    `
        )
        .join('');
};

const openScheduleModal = (e) => {
    e.preventDefault();

    document.querySelectorAll('.schedule-row').forEach((row) => {
        const day = row.dataset.day;
        const chk = row.querySelector('.chk-day');
        const saved = localSchedules.find((h) => h.dia === day);
        chk.checked = Boolean(saved);
        const entrada = row.querySelector('.entrada');
        const salida = row.querySelector('.salida');
        entrada.disabled = salida.disabled = !saved;
        entrada.value = saved?.hora_entrada ?? '16:00';
        salida.value = saved?.hora_salida ?? '';
        salida.setCustomValidity('');
    });

    document.getElementById('schedule-modal').className = 'custom-modal-visible sub-modal';
};

const closeScheduleModal = () => {
    document.getElementById('schedule-modal').className = 'custom-modal-hidden sub-modal';
};

const saveScheduleState = () => {
    const tempSchedules = [];
    for (const row of document.querySelectorAll('.schedule-row')) {
        if (!row.querySelector('.chk-day').checked) continue;
        const entrada = row.querySelector('.entrada');
        const salida = row.querySelector('.salida');
        salida.setCustomValidity(
            salida.valueAsNumber <= entrada.valueAsNumber ? 'La salida debe ser posterior a la entrada.' : ''
        );
        if (!entrada.reportValidity() || !salida.reportValidity()) return;
        tempSchedules.push({ dia: row.dataset.day, hora_entrada: entrada.value, hora_salida: salida.value });
    }

    agendaEditada = true;
    localSchedules = tempSchedules;
    renderScheduleTags();
    closeScheduleModal();
};

const handleSaveEmployee = async () => {
    const errorEl = document.getElementById('form-error-msg');
    errorEl.className = 'error-text-hidden';

    const nombre = document.getElementById('emp-nombre').value;
    const ci = document.getElementById('emp-ci').value;
    const telefono = document.getElementById('emp-telefono').value;
    const contrasenia = document.getElementById('emp-contrasenia').value;
    const correoVal = document.getElementById('emp-correo').value;

    if (!nombre || !ci || !telefono || (!EDIT_ID && !contrasenia)) {
        errorEl.textContent = 'Nombre, CI, Teléfono y Contraseña son obligatorios.';
        errorEl.className = 'error-text-visible';
        return;
    }

    if (contrasenia.trim() !== '' && [...contrasenia].length < LARGO_MINIMO_CONTRASENIA) {
        errorEl.textContent = `La contraseña debe tener al menos ${LARGO_MINIMO_CONTRASENIA} caracteres.`;
        errorEl.className = 'error-text-visible';
        return;
    }

    const autoriza = document.getElementById('emp-autoriza').value;
    const data = {
        nombre,
        ci,
        telefono,
        rol: document.getElementById('emp-rol').value,
        activo: document.getElementById('emp-activo').value === 'true',
        // '' = según su rol (RF-43, ADR-017)
        autoriza_asistencias: autoriza === '' ? null : autoriza === 'true',
        correo: correoVal.trim() !== '' ? correoVal : null
    };

    // No reenviar agendas antiguas sin salida al editar solo los datos del empleado.
    if (agendaEditada) data.horarios = localSchedules;

    if (contrasenia.trim() !== '') {
        data.contrasenia = contrasenia;
    }

    const method = EDIT_ID ? 'PUT' : 'POST';
    const url = EDIT_ID ? `/empleados/${EDIT_ID}` : '/empleados';

    try {
        const res = await authFetch(url, { method, body: JSON.stringify(data) });
        if (res.ok) {
            closeAllModals();
            await loadEmployees();
        } else {
            const err = await res.json();
            errorEl.textContent = `Error: ${err.message || 'No se pudo guardar'}`;
            errorEl.className = 'error-text-visible';
        }
    } catch (e) {
        errorEl.textContent = 'Error de conexión con el servidor.';
        errorEl.className = 'error-text-visible';
    }
};

const openStatusModal = (emp) => {
    ITEM_PARA_TOGGLE = emp;
    const nextStatus = !emp.activo;
    const msg = document.getElementById('status-modal-message');
    const btnConfirm = document.getElementById('btn-status-confirm');

    if (msg)
        msg.innerHTML = `¿Deseas <strong>${escaparHTML(nextStatus ? 'activar' : 'anular')}</strong> al empleado <br> "<strong>${escaparHTML(emp.nombre)}</strong>"?`;

    if (btnConfirm) {
        btnConfirm.className = 'btn-primary ' + (nextStatus ? 'confirm-activar' : 'confirm-desactivar');
        btnConfirm.textContent = nextStatus ? 'Activar Empleado' : 'Anular Empleado';
    }

    document.getElementById('status-modal').className = 'custom-modal-visible';
    document.getElementById('modal-overlay').className = 'modal-overlay-visible';
};

const handleConfirmToggle = async () => {
    if (!ITEM_PARA_TOGGLE) return;

    try {
        const res = await authFetch(`/empleados/${ITEM_PARA_TOGGLE.id}`, {
            method: 'PUT',
            body: JSON.stringify({ activo: !ITEM_PARA_TOGGLE.activo })
        });
        if (res.ok) {
            closeAllModals();
            await loadEmployees();
        } else {
            // Por ejemplo, 409 al desactivar al último administrador activo (#109)
            const err = await res.json();
            closeAllModals();
            mostrarNotificacion('No se pudo cambiar el estado', err.message || 'Error al guardar.');
        }
    } catch (e) {
        console.error(e);
    }
};

const closeAllModals = () => {
    document.getElementById('modal-overlay').className = 'modal-overlay-hidden';
    document.getElementById('employee-modal').className = 'custom-modal-hidden';
    document.getElementById('status-modal').className = 'custom-modal-hidden';
    document.getElementById('schedule-modal').className = 'custom-modal-hidden sub-modal';
    EDIT_ID = null;
    ITEM_PARA_TOGGLE = null;
    localSchedules = [];
};
