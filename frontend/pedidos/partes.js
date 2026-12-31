// Piezas que comparten las pantallas del mesero (#405) y las de cocina y cafetería (#406): cabecera, barra de abajo,
// pestaña Cuenta y el foco del teclado al volver a dibujar.
import { escaparHTML, nombreRol } from '../js/utils.js';
import { ZONAS } from './logica.js';

export const atributo = (si, nombre) => (si ? nombre : '');

// Flecha de volver, a la izquierda del título. Es un dibujo: el lector de pantalla lee `nombre`
const flechaHTML = ({ accion, nombre }) =>
    `<button type="button" class="meseroAtras" data-accion="${escaparHTML(accion)}" aria-label="${escaparHTML(nombre)}">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12H4m7-7-7 7 7 7"/></svg>
    </button>`;

// `volver`: { accion, nombre } para mostrar la flecha
export function cabeceraHTML(titulo, detalle, accionHTML = '', volver = null) {
    const atrasHTML = volver ? flechaHTML(volver) : '';
    return `<header class="meseroCabecera">
        ${atrasHTML}
        <div>
            <h2>${escaparHTML(titulo)}</h2>
            <p>${escaparHTML(detalle)}</p>
        </div>
        ${accionHTML}
    </header>`;
}

// Dibujar cambia los botones por otros nuevos: el foco vuelve al que hace lo mismo
export function conservarFoco(contenedor, dibujar) {
    const activo = contenedor.contains(document.activeElement) ? document.activeElement : null;
    const { accion, id, indice, nota } = activo?.dataset ?? {};
    dibujar();
    if (!accion) return;
    [...contenedor.querySelectorAll('[data-accion]')]
        .find(
            ({ dataset }) =>
                dataset.accion === accion && dataset.id === id && dataset.indice === indice && dataset.nota === nota
        )
        ?.focus();
}

// Barra de abajo. `textos`: lo que dice cada pestaña, por su data-id. `novedad`: el punto rojo de Cuenta
export function marcarPestanas(pestanas, textos, marcada, novedad) {
    for (const boton of pestanas.querySelectorAll('button')) {
        const { id } = boton.dataset;
        const texto = boton.querySelector('span');
        if (texto.textContent !== textos[id]) texto.textContent = textos[id];
        if (id === marcada) boton.setAttribute('aria-current', 'page');
        else boton.removeAttribute('aria-current');
        if (id === 'cuenta') boton.querySelector('i').hidden = !novedad;
    }
}

// Lo que no se usa a cada rato: cambiar de pantalla, actualizar la app y cerrar sesión. Las opciones frenadas no se
// pueden tocar mientras se guarda algo a medias.
export function cuentaHTML(actual, { avisosHTML = '', hayVersion = false, frenada = false } = {}) {
    const { nombre, rol } = actual.empleado ?? {};
    const nombresDeZona = { MESAS: 'Mesas', ...ZONAS };
    const frenadoHTML = atributo(frenada, 'disabled');
    const botonesHTML = actual.zonas
        .map(
            (zona) => `<button type="button" data-accion="pantalla" data-id="${escaparHTML(zona)}"
                aria-pressed="${escaparHTML(zona === actual.zona)}" ${frenadoHTML}>${escaparHTML(nombresDeZona[zona])}</button>`
        )
        .join('');
    const zonasHTML =
        actual.zonas.length > 1
            ? `<h3 class="meseroDetalle">Pantalla</h3>
                <div class="meseroOpciones" role="group" aria-label="Pantalla">${botonesHTML}</div>`
            : '';
    const versionHTML = hayVersion
        ? `<button type="button" class="meseroVersion" data-accion="version" ${frenadoHTML}>Hay una versión nueva: tocar para actualizar</button>`
        : '';
    return `${cabeceraHTML('Cuenta', [nombre, nombreRol(rol)].filter(Boolean).join(' · '))}
        ${avisosHTML}${zonasHTML}${versionHTML}
        <button type="button" class="meseroPeligro meseroSalir" data-accion="salir" ${frenadoHTML}>Cerrar sesión</button>`;
}
