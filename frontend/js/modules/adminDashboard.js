import { authFetch } from '../api.js';
import { mostrarNotificacion, escaparHTML, fechaLocalISO, sumarDias, textoDinero } from '../utils.js';
import { MODO_ENTRADA, modoDelLocal } from '../entrada.js';
import { avisarRespaldos } from './adminRespaldos.js';

let chartIngresosInst = null;
let chartDistribucionInst = null;
let chartOrdenesInst = null;
let ultimosDatos = null;
let observadorDelTema = null;
let pedido = 0; // si se cambia de período antes de que llegue la respuesta, la anterior no se pinta

export const initAdminDashboard = () => {
    configurarFiltros();
    cargarDatosDashboard();
    avisarRespaldos(document.getElementById('aviso-respaldos'));
    seguirElTema();
};

// El lienzo de una gráfica no se entera de las variables CSS: al cambiar de modo hay que dibujarla otra vez
const seguirElTema = () => {
    if (observadorDelTema) return;
    observadorDelTema = new MutationObserver(() => {
        if (ultimosDatos && document.getElementById('chart-ingresos')) dibujarGraficas(ultimosDatos);
    });
    observadorDelTema.observe(document.body, { attributes: true, attributeFilter: ['class'] });
};

// Los períodos son radios. "Elegir fechas" abre Desde y Hasta con el período que se estaba viendo, sin volver a
// pedir los datos; desde ahí, cada cambio de fecha los actualiza
const configurarFiltros = () => {
    const radios = document.querySelectorAll('input[name="rangoTiempo"]');
    const fechas = document.getElementById('fechas-propias');
    const inputInicio = document.getElementById('fecha-inicio');
    const inputFin = document.getElementById('fecha-fin');
    let modoAnterior = document.querySelector('input[name="rangoTiempo"]:checked').value;

    radios.forEach((radio) => {
        radio.addEventListener('change', () => {
            const propias = radio.value === 'custom';
            fechas.hidden = !propias;
            document.getElementById('error-fechas').textContent = '';
            if (propias) {
                const { inicio, fin } = calcularRango(modoAnterior, new Date());
                inputInicio.value = inicio;
                inputFin.value = fin;
            } else {
                modoAnterior = radio.value;
                cargarDatosDashboard();
            }
        });
    });

    for (const input of [inputInicio, inputFin]) input.addEventListener('change', cargarDatosDashboard);
};

export const calcularRango = (modo, fecha) => {
    const hoy = fechaLocalISO(fecha);
    if (modo === 'todos') return { inicio: '', fin: '' };
    if (modo === 'ayer') {
        const ayer = sumarDias(hoy, -1);
        return { inicio: ayer, fin: ayer };
    }
    if (modo === 'estaSemana' || modo === 'semanaAnterior') {
        // La semana empieza el lunes (RF-46)
        const diasDesdeLunes = (new Date(hoy).getUTCDay() + 6) % 7;
        const lunes = sumarDias(hoy, -diasDesdeLunes);
        if (modo === 'semanaAnterior') return { inicio: sumarDias(lunes, -7), fin: sumarDias(lunes, -1) };
        return { inicio: lunes, fin: hoy };
    }
    if (modo === 'esteMes') return { inicio: hoy.slice(0, 8) + '01', fin: hoy };
    if (modo === 'semana') return { inicio: sumarDias(hoy, -6), fin: hoy };
    if (modo === 'mes') return { inicio: sumarDias(hoy, -29), fin: hoy };
    return { inicio: hoy, fin: hoy };
};

// Qué hacer con las fechas escritas a mano: con una a medias (o con el año todavía sin terminar de escribir)
// se espera; al revés, se avisa
export const revisarFechas = (inicio, fin) => {
    const incompleta = (fecha) => !fecha || fecha < '1000';
    if (incompleta(inicio) || incompleta(fin)) return { rango: null, error: '' };
    if (inicio > fin) return { rango: null, error: '«Desde» tiene que ser antes que «Hasta»' };
    return { rango: { inicio, fin }, error: '' };
};

const obtenerRangoFechas = () => {
    const modo = document.querySelector('input[name="rangoTiempo"]:checked').value;
    if (modo !== 'custom') return calcularRango(modo, new Date());

    const { rango, error } = revisarFechas(
        document.getElementById('fecha-inicio').value,
        document.getElementById('fecha-fin').value
    );
    document.getElementById('error-fechas').textContent = error;
    return rango;
};

// Cómo cobra hoy el local; si no se puede leer, por tamaño (la tarjeta sale igual si hubo entradas)
const leerModoDelLocal = async () => {
    try {
        const res = await authFetch('/configuracion');
        if (res.ok) return modoDelLocal(await res.json()).modo_juegos;
    } catch (e) {
        console.error(e);
    }
    return modoDelLocal(null).modo_juegos;
};

const cargarDatosDashboard = async () => {
    const rango = obtenerRangoFechas();
    if (!rango) return;

    let url = '/reportes/dashboard';
    if (rango.inicio && rango.fin) {
        url += `?inicio=${rango.inicio}&fin=${rango.fin}`;
    }

    const este = ++pedido;
    const vigente = () => este === pedido && document.getElementById('kpi-ingresos');
    try {
        const [res, modo] = await Promise.all([authFetch(url), leerModoDelLocal()]);
        const data = res.ok ? await res.json() : null;
        if (!vigente()) return;
        if (!data) {
            mostrarNotificacion('Error', 'No se pudieron cargar los datos', true);
            return;
        }
        actualizarKPIs(data.totales);
        actualizarEntradas(modo, data.entradas);
        document.getElementById('kpi-mesas').textContent = textoMesas(data.mesas);
        const atrasosHTML = listaAtrasosHTML(data.atrasos.empleados);
        document.getElementById('lista-atrasos').innerHTML = atrasosHTML;
        ultimosDatos = data;
        dibujarGraficas(data);
        actualizarRankings(data.rankings);
    } catch (e) {
        console.error(e);
        if (vigente()) mostrarNotificacion('Error', 'Fallo de conexión', true);
    }
};

// "77.5 % en efectivo · 22.5 % por QR"; sin ventas no hay reparto que mostrar
export const textoReparto = ({ ingresos, efectivo, qr }) => {
    if (!(ingresos > 0)) return '';
    const parte = (monto) => ((monto / ingresos) * 100).toFixed(1);
    return `${parte(efectivo)} % en efectivo · ${parte(qr)} % por QR`;
};

const actualizarKPIs = (totales) => {
    document.getElementById('kpi-ingresos').textContent = textoDinero(totales.ingresos);
    document.getElementById('kpi-reparto').textContent = textoReparto(totales);
    document.getElementById('kpi-promedio-ingreso').textContent = textoDinero(totales.ingresoPromedioDiario);
    document.getElementById('kpi-ordenes').textContent = totales.ordenes;
    document.getElementById('kpi-promedio-ordenes').textContent = `${totales.ordenesPromedioDiario.toFixed(1)} por día`;
    document.getElementById('kpi-reservas').textContent = totales.reservas;
};

// La tarjeta sale si el local cobra entrada por persona, o si en el período se cobró alguna: cambiar de modo
// no esconde lo ya cobrado
export const mostrarEntradas = (modo, entradas) =>
    modo === MODO_ENTRADA || Number(entradas?.personas ?? 0) > 0 || Number(entradas?.monto ?? 0) > 0;

export const textoPersonas = (personas) => `${personas} ${personas === 1 ? 'persona' : 'personas'}`;

// Entradas por persona del rango (#233), como las calcula la API (#231)
const actualizarEntradas = (modo, entradas) => {
    document.getElementById('cifra-entradas').hidden = !mostrarEntradas(modo, entradas);
    document.getElementById('kpi-entradas-personas').textContent = textoPersonas(Number(entradas?.personas ?? 0));
    document.getElementById('kpi-entradas-monto').textContent = `${textoDinero(entradas?.monto)} cobrados`;
};

export const textoMesas = ({ ocupadas, total }) => `${ocupadas} de ${total}`;

// El porcentaje (de un día de sueldo) y los Bs no se suman entre sí
export const textoDescuentoAtrasos = (porcentaje, monto) => {
    if (porcentaje > 0) {
        const bs = monto > 0 ? ` y ${textoDinero(monto)}` : '';
        return `Se descuenta el ${porcentaje} % de un día${bs}`;
    }
    return monto > 0 ? `Se descuentan ${textoDinero(monto)}` : 'No se descuenta nada';
};

export function listaAtrasosHTML(empleados) {
    if (!empleados.length) return '<li>Nadie llegó tarde en estas fechas</li>';
    return empleados
        .map(({ nombre, cantidad, porcentaje_acumulado, monto_acumulado, quitados }) => {
            const atrasos = `${cantidad} ${cantidad === 1 ? 'atraso' : 'atrasos'}`;
            const quitadosTexto = quitados
                ? ` · ${quitados} ${quitados === 1 ? 'descuento quitado' : 'descuentos quitados'}`
                : '';
            const descuento = textoDescuentoAtrasos(porcentaje_acumulado, monto_acumulado) + quitadosTexto;
            return `<li><span><strong>${escaparHTML(nombre)}</strong> · ${escaparHTML(atrasos)}<br>${escaparHTML(descuento)}</span></li>`;
        })
        .join('');
}

export const textoVeces = (cantidad) => `${cantidad} ${Number(cantidad) === 1 ? 'vez' : 'veces'}`;

const actualizarRankings = (rankings) => {
    const renderLista = (id, arr) => {
        const ul = document.getElementById(id);
        ul.innerHTML = arr.length === 0 ? '<li>Nada en estas fechas</li>' : '';
        arr.forEach((item) => {
            ul.innerHTML += `<li><span>${escaparHTML(item[0])}</span> <span class="ranking-qty">${escaparHTML(textoVeces(item[1]))}</span></li>`;
        });
    };

    renderLista('lista-top-comidas', rankings.comidas);
    renderLista('lista-top-juegos', rankings.juegos);
};

const MESES = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

// "18 dic"; si el rango abarca más de un año, con el año
export function etiquetasDeFechas(fechas) {
    const variosAnios = new Set(fechas.map((f) => String(f).slice(0, 4))).size > 1;
    return fechas.map((fecha) => {
        const [anio, mes, dia] = String(fecha).split('-');
        if (!dia) return fecha;
        return `${Number(dia)} ${MESES[Number(mes) - 1]}${variosAnios ? ` ${anio}` : ''}`;
    });
}

const dibujarGraficas = (data) => {
    const estilos = getComputedStyle(document.body);
    const color = (nombre) => estilos.getPropertyValue(nombre).trim();
    const linea = color('--color-border');

    Chart.defaults.color = color('--color-texto-tenue');
    Chart.defaults.font.family = color('--fuente-base');

    if (chartIngresosInst) chartIngresosInst.destroy();
    if (chartDistribucionInst) chartDistribucionInst.destroy();
    if (chartOrdenesInst) chartOrdenesInst.destroy();

    const etiquetas = etiquetasDeFechas(data.graficas.etiquetas);
    // El título de la tarjeta ya dice qué es: sin leyenda en la línea y las barras
    const sinLeyenda = { legend: { display: false } };
    const ejes = { x: { grid: { display: false } }, y: { grid: { color: linea }, beginAtZero: true } };

    const ctxIngresos = document.getElementById('chart-ingresos').getContext('2d');
    chartIngresosInst = new Chart(ctxIngresos, {
        type: 'line',
        data: {
            labels: etiquetas,
            datasets: [
                {
                    label: 'Ingresos (Bs)',
                    data: data.graficas.ingresos,
                    borderColor: color('--color-primario'),
                    backgroundColor: color('--color-primario'),
                    borderWidth: 2
                }
            ]
        },
        options: { responsive: true, maintainAspectRatio: false, plugins: sinLeyenda, scales: ejes }
    });

    const ctxDist = document.getElementById('chart-distribucion').getContext('2d');
    chartDistribucionInst = new Chart(ctxDist, {
        type: 'doughnut',
        data: {
            labels: ['Comida y bebida', 'Juegos'],
            datasets: [
                {
                    data: [data.distribucion.comida, data.distribucion.juegos],
                    backgroundColor: [color('--color-aviso-texto'), color('--color-info-texto')],
                    borderWidth: 0
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '65%',
            plugins: { legend: { position: 'bottom', labels: { boxWidth: 10, boxHeight: 10 } } }
        }
    });

    const ctxOrdenes = document.getElementById('chart-ordenes').getContext('2d');
    chartOrdenesInst = new Chart(ctxOrdenes, {
        type: 'bar',
        data: {
            labels: etiquetas,
            datasets: [
                {
                    label: 'Cantidad de Órdenes',
                    data: data.graficas.ordenes,
                    backgroundColor: color('--color-neutro'),
                    borderRadius: 4
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: sinLeyenda,
            // Las órdenes se cuentan enteras: sin medias marcas en el eje
            scales: { ...ejes, y: { ...ejes.y, ticks: { precision: 0 } } }
        }
    });
};
