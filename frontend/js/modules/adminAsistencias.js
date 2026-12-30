import { authFetch } from '../api.js';
import { fechaLocalISO, mostrarNotificacion, textoFecha } from '../utils.js';
import { calcularSueldoNeto, lineasDescuento, textoDescuento } from '../sueldoNeto.js';

function elemento(tipo, texto) {
    const nodo = document.createElement(tipo);
    nodo.textContent = texto;
    return nodo;
}

function descripcion(a) {
    const motivo = a.estado === 'PRESENTE' ? (a.minutos ? 'Atraso de ' + a.minutos + ' min' : 'Presente') : a.estado;
    return textoFecha(a.fecha) + ' · ' + motivo + (a.aprobado ? '' : ' · Sin confirmar');
}

function abrirNeto(empleado, mes) {
    const ventana = document.getElementById('ventana-neto');
    const sueldo = document.getElementById('sueldo-mensual');
    const resultado = document.getElementById('resultado-neto');
    const lista = document.getElementById('lineas-neto');
    const dias = empleado.dias_de_trabajo_del_mes;
    const lineas = lineasDescuento(empleado.asistencias);
    document.getElementById('titulo-neto').textContent = 'Sueldo neto · ' + empleado.nombre;
    document.getElementById('dias-neto').textContent = mes + ' · ' + dias + ' días con horario';

    function calcular() {
        const neto = calcularSueldoNeto(sueldo.valueAsNumber, dias, lineas);
        resultado.textContent = !dias
            ? 'Sin días con horario. No se puede calcular el neto.'
            : neto === null || !sueldo.validity.valid
              ? 'Escribe un sueldo válido.'
              : 'Sueldo neto · Bs ' + neto.toFixed(2);
    }

    for (const linea of lineas) {
        const etiqueta = elemento(
            'label',
            descripcion(linea) + ' · ' + (textoDescuento(linea.porcentaje, linea.monto) || 'sin descuento') + ' '
        );
        const casilla = document.createElement('input');
        casilla.type = 'checkbox';
        casilla.checked = linea.aceptado;
        casilla.onchange = () => {
            linea.aceptado = casilla.checked;
            calcular();
        };
        etiqueta.append(casilla, ' Aceptado');
        lista.append(etiqueta);
    }
    if (!lineas.length) lista.textContent = 'Sin descuentos ni asistencias pendientes.';
    sueldo.oninput = calcular;
    ventana.onclose = () => {
        sueldo.value = '';
        sueldo.oninput = null;
        resultado.textContent = '';
        lista.replaceChildren();
    };
    document.getElementById('cerrar-neto').onclick = () => ventana.close();
    calcular();
    ventana.showModal();
    sueldo.focus();
}

// Quitar o restaurar el descuento (RF-44). El servidor lo guarda; después se vuelve a pedir el mes entero.
async function cambiarDescuento(asistencia, recargar) {
    try {
        const respuesta = await authFetch('/asistencias/' + Number(asistencia.id) + '/descuento', {
            method: 'PUT',
            body: JSON.stringify({ quitado: !asistencia.descuento_quitado })
        });
        if (!respuesta.ok) {
            const { message } = await respuesta.json().catch(() => ({}));
            mostrarNotificacion('Error', message || 'No se pudo cambiar el descuento.', true);
        }
    } catch {
        mostrarNotificacion('Error', 'Fallo de conexión.', true);
    }
    await recargar();
}

function renglon(asistencia, recargar) {
    const { descuento_quitado: quitado } = asistencia;
    const original = textoDescuento(asistencia.descuento_original, asistencia.monto_original);
    const texto = descripcion(asistencia) + ' · ' + (original || 'sin descuento') + (quitado ? ' quitado' : '');
    const nodo = elemento('p', texto + ' ');
    nodo.className = 'renglon-asistencia';
    if (original) {
        const boton = elemento('button', quitado ? 'Restaurar descuento' : 'Quitar descuento');
        boton.type = 'button';
        boton.className = quitado ? 'btn-limpiar' : 'btn-quitar';
        boton.onclick = () => {
            boton.disabled = true;
            cambiarDescuento(asistencia, recargar);
        };
        nodo.append(boton);
    }
    return nodo;
}

// Los porcentajes y los montos no se pueden sumar entre sí: se muestran los dos
function acumulado({ porcentaje_acumulado: porcentaje, monto_acumulado: monto }) {
    return porcentaje + ' %' + (monto ? ' y ' + textoDescuento(0, monto) : '');
}

function ficha(empleado, mes, recargar) {
    const ficha = document.createElement('article');
    const boton = elemento('button', 'Sueldo neto');
    boton.className = 'btn-limpiar btn-neto';
    boton.onclick = () => abrirNeto(empleado, mes);
    ficha.append(
        elemento('h3', empleado.nombre),
        elemento('strong', 'Atrasos acumulados · ' + acumulado(empleado)),
        boton
    );
    if (empleado.sin_confirmar) {
        const aviso = elemento('p', 'Llegadas sin confirmar · ' + empleado.sin_confirmar);
        aviso.className = 'aviso-sin-confirmar';
        ficha.append(aviso);
    }
    const porRevisar = empleado.asistencias.filter(
        (a) => a.minutos || a.descuento_original || a.monto_original || a.estado !== 'PRESENTE' || !a.aprobado
    );
    for (const a of porRevisar) ficha.append(renglon(a, recargar));
    if (!porRevisar.length) {
        const nada = elemento('p', 'Sin atrasos, faltas ni permisos este mes.');
        nada.className = 'sin-novedad';
        ficha.append(nada);
    }
    return ficha;
}

export function initAdminAsistencias() {
    const selector = document.getElementById('mes-asistencias');
    const lista = document.getElementById('lista-asistencias');
    selector.value = fechaLocalISO().slice(0, 7);
    async function cargar() {
        const mes = selector.value;
        lista.textContent = 'Selecciona un mes válido.';
        if (!mes || !selector.validity.valid) return;
        if (!lista.querySelector('article')) lista.textContent = 'Cargando asistencias…';
        try {
            const respuesta = await authFetch('/reportes/asistencias?mes=' + encodeURIComponent(mes));
            if (!respuesta.ok) throw new Error('Error al consultar asistencias');
            const { empleados } = await respuesta.json();
            if (mes !== selector.value) return;
            lista.replaceChildren(...empleados.map((empleado) => ficha(empleado, mes, cargar)));
            if (!empleados.length) lista.textContent = 'No hay empleados para este mes.';
        } catch {
            if (mes === selector.value)
                lista.textContent = 'No se pudo cargar el reporte. Vuelve a seleccionar el mes.';
        }
    }
    selector.addEventListener('change', cargar);
    cargar();
}
