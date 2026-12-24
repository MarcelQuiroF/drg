import { authFetch } from '../api.js';
import { activarMenu, iniciarAutoRefresco } from '../utils.js';
import { agruparPorEstado, buscarMesas, datosDeTarjeta, descripcionDeTarjeta } from '../mesasDelSalon.js';
import { cargarProductosPage } from './productos.js';

const SEGUNDOS_REFRESCO = 15;

// Lo último que respondió el servidor: buscar filtra esto, sin volver a pedirlo
let mesasDelPiso = [];
let ahora = new Date();

const selectorDePiso = () => document.querySelector('.dropDownPiso');

export const initMesas = () => {
    mesasDelPiso = [];
    document.getElementById('buscar-mesa')?.addEventListener('input', pintar);
    cargarPisos();
    // El total y el tiempo abierta cambian solos: sin esto la pantalla mostraría datos viejos
    iniciarAutoRefresco(cargarMesas, SEGUNDOS_REFRESCO);
};

const cargarPisos = async () => {
    try {
        const response = await authFetch('/pisos?activo=true');
        if (!response?.ok) return;
        const pisos = await response.json();
        const select = selectorDePiso();
        if (!select) return;

        if (pisos.length === 0) {
            select.replaceChildren(new Option('Sin pisos', ''));
            avisar('No hay pisos activos.');
            return;
        }
        pisos.sort((a, b) => a.numero - b.numero);
        select.replaceChildren(...pisos.map((piso) => new Option(piso.nombre, piso.id)));
        select.addEventListener('change', cargarMesas);
        await cargarMesas();
    } catch (error) {
        console.error('Error cargando pisos:', error);
    }
};

const cargarMesas = async () => {
    const pisoId = selectorDePiso()?.value;
    if (!pisoId) return;
    try {
        const response = await authFetch(`/mesas?piso_id=${encodeURIComponent(pisoId)}&activo=true`);
        if (!response?.ok) return;
        const mesas = await response.json();
        // Si mientras tanto se eligió otro piso o se salió de la pantalla, esta respuesta ya no sirve
        if (selectorDePiso()?.value !== pisoId) return;
        mesasDelPiso = mesas;
        ahora = new Date(response.headers.get('Date') ?? Date.now());
        pintar();
    } catch (error) {
        console.error('Error cargando mesas:', error);
    }
};

function avisar(texto) {
    const aviso = document.getElementById('mesas-aviso');
    if (aviso.textContent !== texto) aviso.textContent = texto;
    aviso.hidden = !texto;
    document.getElementById('mesas-columnas').hidden = Boolean(texto);
}

function pintar() {
    const columnas = document.getElementById('mesas-columnas');
    if (!columnas) return;

    const encontradas = buscarMesas(mesasDelPiso, document.getElementById('buscar-mesa').value);
    if (mesasDelPiso.length === 0) return avisar('No hay mesas en este piso.');
    if (encontradas.length === 0) return avisar('Ninguna mesa de este piso coincide con la búsqueda.');
    avisar('');

    // El refresco automático vuelve a pintar las tarjetas: con teclado no se debe perder la mesa elegida
    const conFoco = columnas.contains(document.activeElement) ? document.activeElement.id : null;
    const grupos = agruparPorEstado(encontradas);
    for (const lista of columnas.querySelectorAll('.mesas-lista')) {
        const columna = lista.dataset.columna;
        lista.replaceChildren(...grupos[columna].map((mesa) => tarjeta(mesa, columna)));
        lista.parentElement.querySelector('.mesas-conteo').textContent = grupos[columna].length;
    }
    if (conFoco) document.getElementById(conFoco)?.focus();
}

// Con textContent, no innerHTML: el nombre del cliente es un dato de la API (#23)
function trozo(clase, texto) {
    if (!texto) return null;
    const elemento = document.createElement('span');
    elemento.className = clase;
    elemento.textContent = texto;
    return elemento;
}

function listaDeReservas({ nombre, lista }) {
    if (lista.length === 0) return null;
    const globo = document.createElement('span');
    globo.className = 'mesa-reservas';
    globo.append(
        trozo('mesa-reservas-titulo', `${nombre} · Próximas reservas`),
        ...lista.map((linea) => trozo('mesa-reservas-linea', linea))
    );
    return globo;
}

function tarjeta(mesa, columna) {
    const datos = datosDeTarjeta(mesa, columna, ahora);
    const boton = document.createElement('button');
    boton.type = 'button';
    boton.id = `mesa-${mesa.id}`;
    boton.className = 'mesa-card boton-plano';
    boton.setAttribute('aria-label', descripcionDeTarjeta(datos, columna));

    boton.append(
        ...[
            trozo('mesa-nombre', datos.nombre),
            trozo(datos.larga ? 'mesa-lateral mesa-larga' : 'mesa-lateral', datos.lateral),
            trozo('mesa-principal', datos.principal),
            trozo('mesa-detalle', datos.detalle),
            trozo('mesa-proxima', datos.proxima),
            listaDeReservas(datos)
        ].filter(Boolean)
    );

    boton.addEventListener('click', () => {
        sessionStorage.setItem('mesaSeleccionada', mesa.id);
        activarMenu('menu-productos');
        cargarProductosPage(mesa.id);
    });
    return boton;
}
