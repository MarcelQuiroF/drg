import { authFetch } from '../api.js';
import { mostrarNotificacion, escaparHTML, nombreRol } from '../utils.js';
import { textoDescuento } from '../sueldoNeto.js';

let relojInterval = null;
let asistenciaAAnularId = null;
// La misma ventana de firma sirve para confirmar las llegadas y para anular una ya confirmada (#30, #331)
let modoFirma = 'confirmar';
let ASISTENCIA_ID_ELIMINAR = null;

const DIAS_SEMANA = ['DOMINGO', 'LUNES', 'MARTES', 'MIERCOLES', 'JUEVES', 'VIERNES', 'SABADO'];

export const cargarAsistenciaPage = async () => {
    iniciarReloj();
    await recargarDatos();
    configurarEventosModales();
    configurarBotonEliminarGlobal();
};

const recargarDatos = async () => {
    renderizarTablas(await cargarDatosHoy());
};

const iniciarReloj = () => {
    if (relojInterval) clearInterval(relojInterval);
    const actualizarReloj = () => {
        const ahora = new Date();
        const opcionesFecha = { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' };
        const fechaEl = document.getElementById('fecha-hoy-display');
        if (fechaEl) {
            const f = ahora.toLocaleDateString('es-ES', opcionesFecha);
            fechaEl.textContent = f.charAt(0).toUpperCase() + f.slice(1);
        }
        const relojEl = document.getElementById('reloj-vivo');
        if (relojEl) relojEl.textContent = ahora.toLocaleTimeString('es-ES', { hour12: false });
    };
    actualizarReloj();
    relojInterval = setInterval(actualizarReloj, 1000);
};

export const cargarDatosHoy = async (pedir = authFetch) => {
    const cargar = async (ruta) => {
        try {
            const res = await pedir(ruta);
            if (res.ok) return { datos: await res.json(), error: '' };
            if (res.status === 403) return { error: 'Sin permiso para ver estos datos.' };
        } catch {
            // Una respuesta ilegible o un fallo de red se informa en la tabla afectada.
        }
        return { error: 'No se pudo cargar la información.' };
    };

    const [empleados, asistencias, perfil] = await Promise.all([
        cargar('/empleados'),
        cargar('/asistencias/hoy'),
        cargar('/empleados/perfil')
    ]);
    // Sin los registros del día no se sabe quién sigue pendiente.
    const errorTurnos = empleados.error || asistencias.error;
    return {
        empleadosHoy: errorTurnos ? [] : empleados.datos.filter((emp) => emp.activo && emp.Horarios),
        asistenciasHoy: asistencias.datos ?? [],
        errorTurnos,
        errorRegistros: asistencias.error,
        permisos: Array.isArray(perfil.datos?.permisos) ? perfil.datos.permisos : []
    };
};

export const botonAnularHTML = (permisos, id) =>
    permisos.includes('asistencia.aprobar')
        ? `<button class="btn-eliminar" data-id="${Number(id)}" title="Anular registro"><i class="fa-solid fa-xmark"></i></button>`
        : '';

const renderizarTablas = ({ empleadosHoy, asistenciasHoy, errorTurnos, errorRegistros, permisos }) => {
    const tbodyTurnos = document.getElementById('turnos-tbody');
    const tbodyRegistros = document.getElementById('registros-tbody');
    if (!tbodyTurnos || !tbodyRegistros) return;

    tbodyTurnos.innerHTML = '';
    tbodyRegistros.innerHTML = '';

    const diaActual = DIAS_SEMANA[new Date().getDay()];
    let contadorTurnos = 0;

    empleadosHoy.forEach((emp) => {
        const yaRegistro = asistenciasHoy.find((a) => a.empleado_id === emp.id);
        if (yaRegistro) return;

        const horarioHoy = emp.Horarios.find((h) => h.dia === diaActual);
        if (!horarioHoy) return;

        contadorTurnos++;
        const tr = document.createElement('tr');
        // El atraso lo calcula el servidor al registrar la llegada (RN-01, #29), no el navegador
        const estadoHTML = '<span class="status-badge status-ontime">Pendiente</span>';

        tr.innerHTML = `
            <td data-label="Empleado"><strong>${escaparHTML(emp.nombre)}</strong></td>
            <td data-label="Rol">${escaparHTML(nombreRol(emp.rol))}</td>
            <td data-label="Hora esperada">${escaparHTML(horarioHoy.hora_entrada.substring(0, 5))}</td>
            <td data-label="Estado actual">${estadoHTML}</td>
            <td data-label="Acción">
                <div class="acciones-turno">
                    <button type="button" class="btn-primary btn-llego">Llegó</button>
                    <button type="button" class="btn-secondary btn-permiso">Permiso</button>
                </div>
            </td>
        `;
        const llego = tr.querySelector('.btn-llego');
        const permiso = tr.querySelector('.btn-permiso');
        llego.onclick = () => registrar(emp, horarioHoy, 'PRESENTE', [llego, permiso]);
        permiso.onclick = () => registrar(emp, horarioHoy, 'PERMISO', [llego, permiso]);
        tbodyTurnos.appendChild(tr);
    });

    if (contadorTurnos === 0) {
        tbodyTurnos.innerHTML = `<tr><td colspan="5" class="celda-vacia">${escaparHTML(errorTurnos || 'No hay turnos pendientes.')}</td></tr>`;
    }

    if (asistenciasHoy.length === 0) {
        tbodyRegistros.innerHTML = `<tr><td colspan="6" class="celda-vacia">${escaparHTML(errorRegistros || 'Aún no hay asistencias registradas hoy.')}</td></tr>`;
    } else {
        asistenciasHoy.forEach((asist) => {
            const tr = document.createElement('tr');

            let claseEstadoHTML = 'estado-asistencia-normal';
            if (asist.estado === 'FALTA') claseEstadoHTML = 'estado-asistencia-falta';
            if (asist.estado === 'PERMISO') claseEstadoHTML = 'estado-asistencia-permiso';

            const descuentoAtrasoHTML = asist.descuento_quitado_en
                ? ' <span class="status-badge status-ontime">Descuento quitado</span>'
                : etiquetaDescuento(asist.DescuentoAtraso);
            const estadoHTML = `<span class="estado-asistencia ${claseEstadoHTML}">${escaparHTML(asist.estado)}</span>${descuentoAtrasoHTML}`;

            const checkIconHTML = asist.aprobado
                ? '<i class="fa-solid fa-circle-check status-aprobado" title="Confirmada"></i>'
                : '<i class="fa-solid fa-clock status-pendiente" title="Sin confirmar"></i>';

            const accionesHTML = botonAnularHTML(permisos, asist.id);
            tr.innerHTML = `
                <td data-label="Empleado"><strong>${escaparHTML(asist.Empleado?.nombre || 'Desconocido')}</strong></td>
                <td data-label="Rol">${escaparHTML(nombreRol(asist.Empleado?.rol) || '-')}</td>
                <td data-label="Hora esperada">${escaparHTML(asist.Horario ? asist.Horario.hora_entrada.substring(0, 5) : '-')}</td>
                <td data-label="Estado">${estadoHTML}</td>
                <td data-label="Confirmación" class="texto-centrado">${checkIconHTML}</td>
                <td data-label="Acciones">${accionesHTML}</td>
            `;

            const anular = tr.querySelector('.btn-eliminar');
            if (anular) {
                anular.onclick = () =>
                    asist.aprobado
                        ? abrirModalFirma('anular', asist.id)
                        : prepararEliminacion(asist.id, asist.Empleado?.nombre || 'Desconocido');
            }
            tbodyRegistros.appendChild(tr);
        });
    }
};

// Lo que calculó el servidor (RN-01, #29): el navegador solo lo muestra
export const textoAtraso = (atraso, estado = 'PRESENTE') => {
    if (estado === 'PERMISO') return 'Permiso registrado.';
    if (!atraso || !atraso.segundos) return 'Llegada registrada a tiempo.';
    const minutos = `${Number(atraso.minutos)} min de atraso`;
    const descuento = textoDescuento(atraso.descuento_porcentual, atraso.descuento_monto);
    if (!descuento) return `Llegada registrada con ${minutos}, sin descuento.`;
    const deQue = atraso.descuento_porcentual ? ' del pago del día' : '';
    return `Llegada registrada con ${minutos}: descuento de ${descuento}${deQue}.`;
};

const etiquetaDescuento = (descuento) => {
    const texto = textoDescuento(descuento?.descuento_porcentual, descuento?.descuento_monto);
    return texto ? ` <span class="status-badge status-late">−${escaparHTML(texto)}</span>` : '';
};

// Un toque (RF-43, #335): sin credenciales. Queda pendiente hasta que la confirma alguien que autoriza
const registrar = async (empleado, horario, estado, botones) => {
    botones.forEach((boton) => (boton.disabled = true));
    const pulsado = botones[estado === 'PRESENTE' ? 0 : 1];
    pulsado.setAttribute('aria-busy', 'true');
    try {
        const res = await authFetch('/asistencias', {
            method: 'POST',
            body: JSON.stringify({ empleado_id: empleado.id, horario_id: horario.id, estado })
        });
        const cuerpo = await res.json().catch(() => ({}));
        if (res.ok) {
            mostrarNotificacion(empleado.nombre, textoAtraso(cuerpo.atraso, estado), false);
        } else {
            mostrarNotificacion('Error', cuerpo.message || 'Error al registrar.', true);
        }
        await recargarDatos();
    } catch {
        mostrarNotificacion('Error', 'Fallo de conexión.', true);
        botones.forEach((boton) => (boton.disabled = false));
    } finally {
        pulsado.removeAttribute('aria-busy');
    }
};

const TEXTOS_FIRMA = {
    confirmar: {
        titulo: 'Confirmar llegadas',
        texto: 'Se confirman todas las llegadas pendientes. Firma alguien con permiso para autorizar asistencias.',
        boton: 'Confirmar'
    },
    anular: {
        titulo: 'Anular una llegada confirmada',
        texto: 'Esta llegada ya está confirmada: para anularla, firma alguien con permiso para autorizar asistencias. El registro queda guardado como anulado.',
        boton: 'Anular'
    }
};

// Qué se confirmó: el servidor confirma todo lo pendiente, no solo lo que se ve en la tabla
export const textoConfirmadas = (confirmadas) =>
    confirmadas.length
        ? `Llegadas confirmadas: ${confirmadas.map((c) => c.empleado.nombre).join(', ')}.`
        : 'No había llegadas sin confirmar.';

const abrirModalFirma = (modo, id = null) => {
    asistenciaAAnularId = id;
    modoFirma = modo;
    document.getElementById('modal-aprobar-titulo').textContent = TEXTOS_FIRMA[modo].titulo;
    document.getElementById('modal-aprobar-texto').textContent = TEXTOS_FIRMA[modo].texto;
    document.getElementById('btn-firmar-aprobar').textContent = TEXTOS_FIRMA[modo].boton;
    document.getElementById('admin-ci').value = '';
    document.getElementById('admin-password').value = '';
    abrirCerrarModal('modal-aprobar', true);
};

const prepararEliminacion = (id, nombre) => {
    ASISTENCIA_ID_ELIMINAR = id;

    const modal = document.getElementById('delete-modal');
    const overlay = document.getElementById('modal-overlay');

    document.getElementById('delete-modal-message').innerHTML =
        `¿Anular el registro de asistencia de <strong>${escaparHTML(nombre)}</strong>?<br><small>El empleado regresará a la lista de turnos pendientes. El registro queda guardado como anulado.</small>`;

    if (modal && overlay) {
        overlay.classList.remove('modal-overlay-hidden');
        overlay.classList.add('modal-overlay-visible');
        modal.classList.remove('custom-modal-hidden');
        modal.classList.add('custom-modal-visible');
    }
};

const abrirCerrarModal = (modalId, abrir) => {
    const modal = document.getElementById(modalId);
    const overlay = document.getElementById('modal-overlay');
    if (modal && overlay) {
        if (abrir) {
            overlay.classList.remove('modal-overlay-hidden');
            overlay.classList.add('modal-overlay-visible');
            modal.classList.remove('custom-modal-hidden');
            modal.classList.add('custom-modal-visible');
        } else {
            modal.classList.remove('custom-modal-visible');
            modal.classList.add('custom-modal-hidden');

            const algunModalAbierto = document.querySelector('.custom-modal-visible');
            if (!algunModalAbierto) {
                overlay.classList.remove('modal-overlay-visible');
                overlay.classList.add('modal-overlay-hidden');
            }
        }
    }
};

const cerrarModalEliminarGlobal = () => {
    const modal = document.getElementById('delete-modal');
    const overlay = document.getElementById('modal-overlay');
    if (modal && overlay) {
        modal.classList.remove('custom-modal-visible');
        modal.classList.add('custom-modal-hidden');

        const algunModalAbierto = document.querySelector('.custom-modal-visible');
        if (!algunModalAbierto) {
            overlay.classList.remove('modal-overlay-visible');
            overlay.classList.add('modal-overlay-hidden');
        }
    }
    ASISTENCIA_ID_ELIMINAR = null;
};

const configurarEventosModales = () => {
    document.getElementById('btn-confirmar-llegadas')?.addEventListener('click', () => abrirModalFirma('confirmar'));

    document
        .getElementById('btn-cerrar-aprobar')
        ?.addEventListener('click', () => abrirCerrarModal('modal-aprobar', false));

    document.getElementById('form-aprobar')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const payload = {
            ci: document.getElementById('admin-ci').value,
            contrasenia: document.getElementById('admin-password').value
        };

        const anular = modoFirma === 'anular';
        try {
            const res = await authFetch(anular ? `/asistencias/${asistenciaAAnularId}` : '/asistencias/confirmar', {
                method: anular ? 'DELETE' : 'POST',
                body: JSON.stringify(payload)
            });

            if (res.ok) {
                const { confirmadas } = await res.json();
                mostrarNotificacion(
                    anular ? 'Anulada' : 'Asistencias',
                    anular ? 'La asistencia quedó anulada.' : textoConfirmadas(confirmadas),
                    false
                );
                abrirCerrarModal('modal-aprobar', false);
                await recargarDatos();
            } else {
                const err = await res.json();
                mostrarNotificacion('Error', err.message || 'Credenciales incorrectas.', true);
            }
        } catch (e) {
            mostrarNotificacion('Error', 'Fallo de conexión.', true);
        }
    });
};

const configurarBotonEliminarGlobal = () => {
    const closeDeleteBtn = document.getElementById('close-delete-modal');
    if (closeDeleteBtn) {
        const newCloseBtn = closeDeleteBtn.cloneNode(true);
        closeDeleteBtn.parentNode.replaceChild(newCloseBtn, closeDeleteBtn);
        newCloseBtn.addEventListener('click', cerrarModalEliminarGlobal);
    }

    const deleteConfirmBtn = document.getElementById('btn-confirm-delete');
    if (deleteConfirmBtn) {
        const newConfirmBtn = deleteConfirmBtn.cloneNode(true);
        deleteConfirmBtn.parentNode.replaceChild(newConfirmBtn, deleteConfirmBtn);

        newConfirmBtn.addEventListener('click', async () => {
            if (!ASISTENCIA_ID_ELIMINAR) return;

            try {
                const res = await authFetch(`/asistencias/${ASISTENCIA_ID_ELIMINAR}`, { method: 'DELETE' });
                if (res.ok) {
                    mostrarNotificacion('Anulado', 'Registro anulado correctamente.', false);
                    cerrarModalEliminarGlobal();
                    await recargarDatos();
                } else {
                    const err = await res.json().catch(() => ({}));
                    mostrarNotificacion('Error', err.message || 'No se pudo anular el registro.', true);
                }
            } catch (e) {
                mostrarNotificacion('Error', 'Fallo de conexión.', true);
            }
        });
    }
};
