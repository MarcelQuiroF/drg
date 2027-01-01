import { authFetch } from '../api.js';
import { mostrarNotificacion, escaparHTML, nombreRol, horaLocal, fechaLocalISO, ZONA_HORARIA } from '../utils.js';
import { textoDescuento } from '../sueldoNeto.js';
import { prepararDialogo } from './dialogo.js';

let relojInterval = null;
// Cuánto se adelanta o atrasa el reloj del equipo frente al del servidor, que es el que pone la hora de llegada
let desfaseReloj = 0;
// La misma ventana sirve para confirmar las llegadas y para anular una (#30, #331)
let modoFirma = 'confirmar';
let asistenciaAAnularId = null;
let pideFirma = true;

const DIAS_SEMANA = ['DOMINGO', 'LUNES', 'MARTES', 'MIERCOLES', 'JUEVES', 'VIERNES', 'SABADO'];

export const cargarAsistenciaPage = async () => {
    configurarVentana();
    iniciarReloj();
    await recargarDatos();
};

const recargarDatos = async () => {
    const datos = await cargarDatosHoy();
    desfaseReloj = datos.desfase;
    renderizarTablas(datos);
};

// El día de la semana de Bolivia, como se guarda en los horarios, aunque el equipo esté en otra zona
export const diaDeLaSemana = (fecha) => DIAS_SEMANA[new Date(`${fechaLocalISO(fecha)}T00:00:00Z`).getUTCDay()];

// El reloj y la fecha de Bolivia: { hora: '16:47:39', fecha: 'Miércoles, 30 de diciembre de 2026' }
export const textoReloj = (instante) => {
    const hora = new Intl.DateTimeFormat('es-ES', {
        timeZone: ZONA_HORARIA,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
        hourCycle: 'h23'
    }).format(instante);
    const fecha = new Intl.DateTimeFormat('es-ES', {
        timeZone: ZONA_HORARIA,
        weekday: 'long',
        year: 'numeric',
        month: 'long',
        day: 'numeric'
    }).format(instante);
    return { hora, fecha: fecha.charAt(0).toUpperCase() + fecha.slice(1) };
};

const ahoraDelServidor = () => new Date(Date.now() + desfaseReloj);

const iniciarReloj = () => {
    if (relojInterval) clearInterval(relojInterval);
    const actualizarReloj = () => {
        const { hora, fecha } = textoReloj(ahoraDelServidor());
        const fechaEl = document.getElementById('fecha-hoy-display');
        if (fechaEl) fechaEl.textContent = fecha;
        const relojEl = document.getElementById('reloj-vivo');
        if (relojEl) relojEl.textContent = hora;
    };
    actualizarReloj();
    relojInterval = setInterval(actualizarReloj, 1000);
};

export const cargarDatosHoy = async (pedir = authFetch) => {
    let desfase = 0;
    const cargar = async (ruta) => {
        try {
            const res = await pedir(ruta);
            const horaDelServidor = Date.parse(res.headers.get('Date') ?? '');
            if (horaDelServidor) desfase = horaDelServidor - Date.now();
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
        permisos: Array.isArray(perfil.datos?.permisos) ? perfil.datos.permisos : [],
        desfase
    };
};

export const botonAnularHTML = (permisos, id) =>
    permisos.includes('asistencia.aprobar')
        ? `<button type="button" class="btn-eliminar" data-id="${Number(id)}">Anular</button>`
        : '';

// Qué pasó con un registro del día, con palabras: { hora, texto, detalle }. Todo lo calculó el servidor (RN-01)
export const textoLlegada = (asistencia) => {
    const { estado, minutos, DescuentoAtraso: descuento } = asistencia;
    const porcentaje = Number(descuento?.descuento_porcentual);
    const texto = textoDescuento(descuento?.descuento_porcentual, descuento?.descuento_monto);
    let detalle = '';
    if (asistencia.descuento_quitado_en) detalle = 'Descuento quitado';
    else if (porcentaje > 0) detalle = `Se descuenta el ${texto} del día`;
    else if (texto) detalle = `Se descuentan ${texto}`;

    if (estado === 'PERMISO') return { hora: '', texto: 'Tiene permiso', detalle };
    if (estado === 'FALTA') return { hora: '', texto: 'Falta', detalle };
    const puntualidad = minutos ? `${Number(minutos)} min tarde` : 'A tiempo';
    return { hora: horaLocal(asistencia.fecha_hora_llegada), texto: puntualidad, detalle };
};

const celdaLlegadaHTML = (asistencia) => {
    const { hora, texto, detalle } = textoLlegada(asistencia);
    const horaHTML = hora ? `<strong>${escaparHTML(hora)}</strong> · ` : '';
    const detalleHTML = detalle ? `<small>${escaparHTML(detalle)}</small>` : '';
    return `<span class="llegada"><span>${horaHTML}${escaparHTML(texto)}</span>${detalleHTML}</span>`;
};

export const filaPorLlegarHTML = (empleado, horario) => `
    <td data-label="Empleado"><strong>${escaparHTML(empleado.nombre)}</strong></td>
    <td data-label="Rol">${escaparHTML(nombreRol(empleado.rol))}</td>
    <td data-label="Entra a las">${escaparHTML(horario.hora_entrada.substring(0, 5))}</td>
    <td data-label="Estado actual"><span class="status-badge status-por-llegar">Pendiente</span></td>
    <td data-label="Marcar">
        <div class="acciones-turno">
            <button type="button" class="btn-primary btn-llego">Llegó</button>
            <button type="button" class="btn-secondary btn-permiso">Tiene permiso</button>
        </div>
    </td>
`;

const renderizarTablas = ({ empleadosHoy, asistenciasHoy, errorTurnos, errorRegistros, permisos }) => {
    const tbodyTurnos = document.getElementById('turnos-tbody');
    const tbodyRegistros = document.getElementById('registros-tbody');
    if (!tbodyTurnos || !tbodyRegistros) return;

    tbodyTurnos.innerHTML = '';
    tbodyRegistros.innerHTML = '';

    const diaActual = diaDeLaSemana(ahoraDelServidor());
    let contadorTurnos = 0;

    empleadosHoy.forEach((emp) => {
        const yaRegistro = asistenciasHoy.find((a) => a.empleado_id === emp.id);
        if (yaRegistro) return;

        const horarioHoy = emp.Horarios.find((h) => h.dia === diaActual);
        if (!horarioHoy) return;

        contadorTurnos++;
        const tr = document.createElement('tr');
        tr.innerHTML = filaPorLlegarHTML(emp, horarioHoy);
        const llego = tr.querySelector('.btn-llego');
        const permiso = tr.querySelector('.btn-permiso');
        llego.onclick = () => registrar(emp, horarioHoy, 'PRESENTE', [llego, permiso]);
        permiso.onclick = () => registrar(emp, horarioHoy, 'PERMISO', [llego, permiso]);
        tbodyTurnos.appendChild(tr);
    });

    if (contadorTurnos === 0) {
        tbodyTurnos.innerHTML = `<tr><td colspan="5" class="celda-vacia">${escaparHTML(errorTurnos || 'No hay turnos pendientes.')}</td></tr>`;
    }

    const pendientes = asistenciasHoy.filter((a) => !a.aprobado);
    // Nunca se apaga: pasada la medianoche quedan por confirmar las de anoche, que no están en la lista de hoy
    const botonConfirmar = document.getElementById('btn-confirmar-llegadas');
    if (botonConfirmar) {
        botonConfirmar.textContent = pendientes.length
            ? `Confirmar llegadas (${pendientes.length})`
            : 'Confirmar llegadas';
        botonConfirmar.onclick = () => abrirVentana('confirmar', { pendientes });
    }

    if (asistenciasHoy.length === 0) {
        tbodyRegistros.innerHTML = `<tr><td colspan="6" class="celda-vacia">${escaparHTML(errorRegistros || 'Aún no hay asistencias registradas hoy.')}</td></tr>`;
        return;
    }

    asistenciasHoy.forEach((asist) => {
        const tr = document.createElement('tr');
        const confirmacionHTML = asist.aprobado
            ? '<span class="status-badge status-ontime">Confirmada</span>'
            : '<span class="status-badge status-pendiente">Sin confirmar</span>';
        const accionesHTML = botonAnularHTML(permisos, asist.id);
        const llegadaHTML = celdaLlegadaHTML(asist);
        tr.innerHTML = `
            <td data-label="Empleado"><strong>${escaparHTML(asist.Empleado?.nombre || 'Desconocido')}</strong></td>
            <td data-label="Rol">${escaparHTML(nombreRol(asist.Empleado?.rol) || '-')}</td>
            <td data-label="Entraba a las">${escaparHTML(asist.Horario ? asist.Horario.hora_entrada.substring(0, 5) : '-')}</td>
            <td data-label="Llegó">${llegadaHTML}</td>
            <td data-label="Confirmación">${confirmacionHTML}</td>
            <td data-label="Acciones">${accionesHTML}</td>
        `;

        const anular = tr.querySelector('.btn-eliminar');
        if (anular) anular.onclick = () => abrirVentana('anular', { asistencia: asist });
        tbodyRegistros.appendChild(tr);
    });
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

// Qué se confirmó: el servidor confirma todo lo pendiente, no solo lo que se ve en la tabla
export const textoConfirmadas = (confirmadas) =>
    confirmadas.length
        ? `Llegadas confirmadas: ${confirmadas.map((c) => c.empleado.nombre).join(', ')}.`
        : 'No había llegadas sin confirmar.';

const unirConY = (partes) =>
    partes.length > 1 ? `${partes.slice(0, -1).join(', ')} y ${partes.at(-1)}` : (partes[0] ?? '');

// 'Ana Prueba 14:58 y Luis Prueba (permiso)'
export const textoPendientes = (pendientes) =>
    unirConY(
        pendientes.map((a) => {
            const nombre = a.Empleado?.nombre || 'Desconocido';
            return a.estado === 'PERMISO' ? `${nombre} (permiso)` : `${nombre} ${horaLocal(a.fecha_hora_llegada)}`;
        })
    );

// Lo que dice la ventana. Confirmar firma siempre; anular, solo si la llegada ya estaba confirmada (#30)
export const TEXTOS_FIRMA = {
    confirmar: ({ pendientes }) => ({
        titulo:
            pendientes.length === 0
                ? 'Confirmar llegadas'
                : `Confirmar ${pendientes.length} ${pendientes.length === 1 ? 'llegada' : 'llegadas'}`,
        texto: textoPendientes(pendientes) || 'Se confirman todas las llegadas pendientes.',
        boton: 'Confirmar llegadas',
        firma: true
    }),
    anular: ({ asistencia }) => ({
        titulo: `Anular la llegada de ${asistencia.Empleado?.nombre || 'Desconocido'}`,
        texto: 'Vuelve a «Por llegar». El registro queda guardado como anulado.',
        boton: 'Anular llegada',
        firma: Boolean(asistencia.aprobado)
    })
};

const elemento = (id) => document.getElementById(id);

const mostrarError = (mensaje) => {
    elemento('modal-aprobar-error').textContent = mensaje;
    elemento('modal-aprobar-error').hidden = !mensaje;
};

const abrirVentana = (modo, datos) => {
    const { titulo, texto, boton, firma } = TEXTOS_FIRMA[modo](datos);
    modoFirma = modo;
    pideFirma = firma;
    asistenciaAAnularId = datos.asistencia?.id ?? null;
    elemento('modal-aprobar-titulo').textContent = titulo;
    elemento('modal-aprobar-texto').textContent = texto;
    elemento('btn-firmar-aprobar').textContent = boton;
    elemento('form-aprobar').reset();
    elemento('firma-campos').hidden = !firma;
    elemento('admin-ci').disabled = !firma;
    elemento('admin-password').disabled = !firma;
    mostrarError('');
    elemento('modal-aprobar').showModal();
    if (firma) elemento('admin-ci').focus();
};

// El error va dentro de la ventana: un aviso de la página quedaría tapado por ella
const enviar = async () => {
    const anular = modoFirma === 'anular';
    const boton = elemento('btn-firmar-aprobar');
    const firma = pideFirma
        ? { body: JSON.stringify({ ci: elemento('admin-ci').value, contrasenia: elemento('admin-password').value }) }
        : {};
    boton.disabled = true;
    boton.setAttribute('aria-busy', 'true');
    mostrarError('');
    try {
        const res = await authFetch(anular ? `/asistencias/${asistenciaAAnularId}` : '/asistencias/confirmar', {
            method: anular ? 'DELETE' : 'POST',
            ...firma
        });
        const cuerpo = await res.json().catch(() => ({}));
        if (res.ok) {
            elemento('modal-aprobar').close();
            mostrarNotificacion(
                anular ? 'Anulada' : 'Asistencias',
                anular ? 'La llegada quedó anulada.' : textoConfirmadas(cuerpo.confirmadas),
                false
            );
            await recargarDatos();
        } else {
            mostrarError(cuerpo.message || 'No se pudo completar.');
        }
    } catch {
        mostrarError('Fallo de conexión.');
    } finally {
        boton.disabled = false;
        boton.removeAttribute('aria-busy');
    }
};

const configurarVentana = () => {
    // Un toque fuera no la cierra: se perdería lo que se estaba escribiendo
    prepararDialogo(elemento('modal-aprobar'), { cerrarFuera: false });
    elemento('form-aprobar').onsubmit = (e) => {
        e.preventDefault();
        enviar();
    };
};
