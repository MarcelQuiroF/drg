import { authFetch } from '../api.js';
import { fechaLocalISO } from '../utils.js';
import { calcularSueldoNeto, lineasDescuento } from '../sueldoNeto.js';

function elemento(tipo, texto) {
    const nodo = document.createElement(tipo);
    nodo.textContent = texto;
    return nodo;
}

function descripcion(a) {
    const motivo = a.estado === 'PRESENTE' ? (a.minutos ? 'Atraso de ' + a.minutos + ' min' : 'Presente') : a.estado;
    return a.fecha + ' · ' + motivo + (a.aprobado ? '' : ' · Sin confirmar');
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
        const etiqueta = elemento('label', descripcion(linea) + ' · ' + linea.porcentaje + ' % ');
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

function ficha(empleado, mes) {
    const ficha = document.createElement('article');
    const boton = elemento('button', 'Sueldo neto');
    boton.onclick = () => abrirNeto(empleado, mes);
    ficha.append(
        elemento('h3', empleado.nombre),
        elemento('strong', 'Atrasos acumulados · ' + empleado.porcentaje_acumulado + ' %'),
        boton
    );
    const atrasos = empleado.asistencias.filter((a) => a.minutos || a.descuento_porcentual);
    for (const a of atrasos) ficha.append(elemento('p', descripcion(a) + ' · ' + a.descuento_porcentual + ' %'));
    if (!atrasos.length) ficha.append(elemento('p', 'Sin atrasos este mes.'));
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
        lista.textContent = 'Cargando asistencias…';
        try {
            const respuesta = await authFetch('/reportes/asistencias?mes=' + encodeURIComponent(mes));
            if (!respuesta.ok) throw new Error('Error al consultar asistencias');
            const { empleados } = await respuesta.json();
            if (mes !== selector.value) return;
            lista.replaceChildren(...empleados.map((empleado) => ficha(empleado, mes)));
            if (!empleados.length) lista.textContent = 'No hay empleados para este mes.';
        } catch {
            if (mes === selector.value)
                lista.textContent = 'No se pudo cargar el reporte. Vuelve a seleccionar el mes.';
        }
    }
    selector.addEventListener('change', cargar);
    cargar();
}
