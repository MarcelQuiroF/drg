import { authFetch } from '../api.js';
import { fechaLocalISO, mostrarNotificacion, textoFecha } from '../utils.js';
import { calcularSueldoNeto, lineasDescuento, textoDescuento, textoDescuentoDelDia } from '../sueldoNeto.js';
import { prepararDialogo } from './dialogo.js';

function elemento(tipo, texto) {
    const nodo = document.createElement(tipo);
    nodo.textContent = texto;
    return nodo;
}

export function quePaso({ estado, minutos }) {
    if (estado === 'FALTA') return 'Falta';
    if (estado === 'PERMISO') return 'Permiso';
    return minutos ? `Llegó ${minutos} min tarde` : 'A tiempo';
}

// Lo que hay que mirar de un mes: atrasos, faltas, permisos, descuentos y lo que falta confirmar
export const porRevisar = (asistencias) =>
    asistencias.filter(
        (a) => a.minutos || a.descuento_original || a.monto_original || a.estado !== 'PRESENTE' || !a.aprobado
    );

// Primero quien tiene más para revisar; si empatan, por nombre
export const ordenar = (empleados) =>
    [...empleados].sort(
        (a, b) =>
            porRevisar(b.asistencias).length - porRevisar(a.asistencias).length ||
            a.nombre.localeCompare(b.nombre, 'es')
    );

const contar = (cantidad, uno, varios) => (cantidad ? [`${cantidad} ${cantidad === 1 ? uno : varios}`] : []);

// '1 falta · 2 atrasos · Atrasos acumulados: 30 % de un día'. Lo acumulado es solo de los atrasos (RN-11), y los
// porcentajes y los montos no se suman entre sí: se escriben los dos.
export function resumen({ asistencias, porcentaje_acumulado: porcentaje, monto_acumulado: monto }) {
    const partes = [
        ...contar(asistencias.filter((a) => a.estado === 'FALTA').length, 'falta', 'faltas'),
        ...contar(asistencias.filter((a) => a.estado === 'PRESENTE' && a.minutos).length, 'atraso', 'atrasos'),
        ...contar(asistencias.filter((a) => a.estado === 'PERMISO').length, 'permiso', 'permisos')
    ];
    const acumulado = [porcentaje ? `${porcentaje} % de un día` : '', textoDescuento(0, monto)].filter(Boolean);
    if (acumulado.length) partes.push('Atrasos acumulados: ' + acumulado.join(' y '));
    if (!partes.length) {
        partes.push(
            ...contar(asistencias.filter((a) => !a.aprobado).length, 'llegada sin confirmar', 'llegadas sin confirmar')
        );
    }
    return partes.join(' · ') || 'Sin faltas, atrasos ni permisos';
}

function abrirNeto(empleado, mes) {
    const ventana = document.getElementById('ventana-neto');
    const sueldo = document.getElementById('sueldo-mensual');
    const resultado = document.getElementById('resultado-neto');
    const lista = document.getElementById('lineas-neto');
    const dias = empleado.dias_de_trabajo_del_mes;
    const lineas = lineasDescuento(empleado.asistencias);
    document.getElementById('titulo-neto').textContent = 'Sueldo neto de ' + empleado.nombre;
    document.getElementById('dias-neto').textContent =
        mes.split('-').reverse().join('/') + ' · ' + dias + ' días con horario';

    function calcular() {
        const neto = calcularSueldoNeto(sueldo.valueAsNumber, dias, lineas);
        resultado.textContent = !dias
            ? 'Sin días con horario. No se puede calcular el neto.'
            : neto === null || !sueldo.validity.valid
              ? 'Escribe un sueldo válido.'
              : 'Sueldo neto · Bs ' + neto.toFixed(2);
    }

    for (const linea of lineas) {
        const etiqueta = document.createElement('label');
        const casilla = document.createElement('input');
        casilla.type = 'checkbox';
        casilla.checked = linea.aceptado;
        casilla.onchange = () => {
            linea.aceptado = casilla.checked;
            calcular();
        };
        const partes = [
            textoFecha(linea.fecha),
            quePaso(linea),
            ...(linea.aprobado ? [] : ['Sin confirmar']),
            textoDescuentoDelDia(linea.porcentaje, linea.monto) || 'Sin descuento'
        ];
        etiqueta.append(casilla, elemento('span', partes.join(' · ')));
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
    prepararDialogo(ventana, { cerrarFuera: false });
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

function celda(etiqueta, ...contenido) {
    const td = document.createElement('td');
    if (etiqueta) td.dataset.label = etiqueta;
    td.append(...contenido);
    return td;
}

function renglon(asistencia, nombre, recargar) {
    const { descuento_quitado: quitado } = asistencia;
    const original = textoDescuentoDelDia(asistencia.descuento_original, asistencia.monto_original);
    const fecha = textoFecha(asistencia.fecha);

    const paso = [elemento('span', quePaso(asistencia))];
    if (!asistencia.aprobado) {
        const aviso = elemento('span', 'Sin confirmar');
        aviso.className = 'sin-confirmar';
        paso.push(aviso);
    }
    const descuento = elemento('span', original || 'Sin descuento');
    if (quitado) descuento.className = 'quitado';
    const acciones = [];
    if (original) {
        const texto = quitado ? 'Restaurar descuento' : 'Quitar descuento';
        const boton = elemento('button', texto);
        boton.type = 'button';
        boton.className = 'btn-secondary';
        boton.setAttribute('aria-label', `${texto}: ${nombre}, ${fecha}`);
        boton.onclick = async () => {
            boton.disabled = true;
            await cambiarDescuento(asistencia, recargar);
            boton.disabled = false; // si no se pudo recargar, la ficha sigue en pantalla
        };
        acciones.push(boton);
    }

    const tr = document.createElement('tr');
    tr.append(
        celda('Fecha', fecha),
        celda('Qué pasó', ...paso),
        celda('Descuento', ...(quitado ? [descuento, ' Quitado'] : [descuento])),
        celda('', ...acciones)
    );
    return tr;
}

function tabla(empleado, filas, recargar) {
    const tabla = document.createElement('table');
    tabla.className = 'tabla-fichas';
    const cabecera = tabla.createTHead().insertRow();
    for (const titulo of ['Fecha', 'Qué pasó', 'Descuento', '']) {
        const th = elemento(titulo ? 'th' : 'td', titulo);
        cabecera.append(th);
    }
    tabla.createTBody().append(...filas.map((a) => renglon(a, empleado.nombre, recargar)));
    return tabla;
}

function ficha(empleado, mes, recargar) {
    const ficha = document.createElement('article');
    const cabecera = document.createElement('header');
    const boton = elemento('button', 'Calcular sueldo neto');
    boton.type = 'button';
    boton.className = 'btn-secondary btn-neto';
    boton.setAttribute('aria-label', 'Calcular el sueldo neto de ' + empleado.nombre);
    boton.onclick = () => abrirNeto(empleado, mes);
    cabecera.append(elemento('h2', empleado.nombre), elemento('p', resumen(empleado)), boton);
    ficha.append(cabecera);
    const filas = porRevisar(empleado.asistencias);
    if (filas.length) ficha.append(tabla(empleado, filas, recargar));
    return ficha;
}

export function initAdminAsistencias() {
    const selector = document.getElementById('mes-asistencias');
    const lista = document.getElementById('lista-asistencias');
    selector.value = fechaLocalISO().slice(0, 7);
    let mesPintado = null; // el mes que está en pantalla
    let pedido = 0; // con la lista a la vista se puede pedir otra vez antes de la respuesta
    async function cargar() {
        const mes = selector.value;
        const este = ++pedido;
        if (!mes || !selector.validity.valid) {
            mesPintado = null;
            lista.textContent = 'Selecciona un mes válido.';
            return;
        }
        // Al recargar el mismo mes la lista se queda hasta tener la nueva, para que la pantalla no salte (#583)
        const recarga = mes === mesPintado;
        if (!recarga) {
            mesPintado = null;
            lista.textContent = 'Cargando asistencias…';
        }
        try {
            const respuesta = await authFetch('/reportes/asistencias?mes=' + encodeURIComponent(mes));
            if (!respuesta.ok) throw new Error('Error al consultar asistencias');
            const { empleados } = await respuesta.json();
            if (este !== pedido) return;
            mesPintado = mes;
            lista.replaceChildren(...ordenar(empleados).map((empleado) => ficha(empleado, mes, cargar)));
            if (!empleados.length) lista.textContent = 'No hay empleados para este mes.';
        } catch {
            if (este !== pedido || !lista.isConnected) return;
            if (recarga) {
                mostrarNotificacion(
                    'Error',
                    'No se pudo actualizar la lista y puede estar desactualizada. Revisa la conexión y entra de nuevo a Asistencias.'
                );
            } else {
                lista.textContent = 'No se pudo cargar el reporte. Vuelve a seleccionar el mes.';
            }
        }
    }
    selector.addEventListener('change', cargar);
    cargar();
}
