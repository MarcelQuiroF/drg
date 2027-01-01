import { authFetch } from '../api.js';
import { mostrarNotificacion, trabajando } from '../utils.js';
import { textoDeImportacionFallida, textoDeJuegosImportados } from '../importacionTextos.js';

const IMPORTACIONES = [
    {
        plural: 'productos',
        tipo: 'PRODUCTO',
        plantilla: 'productos',
        boton: 'btn-plantilla-prod',
        archivo: 'Plantilla_Productos.xlsx',
        importado: 'Productos importados'
    },
    {
        plural: 'juegos',
        tipo: 'JUEGO',
        plantilla: 'juegos',
        boton: 'btn-plantilla-juegos',
        archivo: 'Plantilla_Juegos.xlsx',
        importado: 'Importación de juegos completada'
    }
];

const porId = (id) => document.getElementById(id);

export const initAdminImportacion = async () => {
    // Los formularios se conectan antes de pedir nada: un envío sin manejador recargaría la página
    IMPORTACIONES.forEach(configurar);
    await Promise.all(IMPORTACIONES.map(cargarCategorias));
};

const configurar = (importacion) => {
    const { plural, plantilla, boton, archivo } = importacion;
    porId(`file-${plural}`).onchange = () => mostrarEleccion(plural);
    porId(`form-import-${plural}`).onsubmit = (e) => {
        e.preventDefault();
        subirExcel(importacion);
    };
    porId(boton).onclick = () => descargarArchivoExcel(`/importacion/plantillas/${plantilla}`, archivo);
};

// El nombre del archivo elegido, "Elegir otro" y el botón de subir encendido; sin archivo, todo lo contrario
const mostrarEleccion = (plural) => {
    const input = porId(`file-${plural}`);
    if (!input) return;
    const file = input.files[0];

    const elegido = porId(`elegido-${plural}`);
    elegido.replaceChildren();
    if (file) {
        const icono = document.createElement('i');
        icono.className = 'fa-solid fa-file-excel';
        icono.setAttribute('aria-hidden', 'true');
        const nombre = document.createElement('b');
        nombre.textContent = file.name;
        elegido.append(icono, nombre);
    }

    const texto = file ? 'Elegir otro' : 'Elegir archivo';
    porId(`elegir-${plural}`).textContent = texto;
    input.setAttribute('aria-label', `${texto} de ${plural}`);
    porId(`btn-submit-${plural}`).disabled = !file;
    porId(`motivo-${plural}`).hidden = Boolean(file);
};

// En cada tarjeta, solo las categorías de su tipo (#216)
const cargarCategorias = async ({ plural, tipo }) => {
    const lista = porId(`categorias-${plural}`);
    const decir = (texto) => {
        const li = document.createElement('li');
        li.textContent = texto;
        lista.replaceChildren(li);
    };
    try {
        const res = await authFetch(`/categorias?tipo=${tipo}`);
        if (!res.ok) return decir('No se pudieron cargar las categorías.');
        const categorias = await res.json();
        if (categorias.length === 0) return decir('Todavía no hay categorías: créalas en Productos.');
        lista.replaceChildren(
            ...categorias.map((cat) => {
                const li = document.createElement('li');
                const numero = document.createElement('b');
                numero.textContent = cat.id;
                li.append(`${cat.nombre} = `, numero);
                return li;
            })
        );
    } catch {
        decir('No se pudieron cargar las categorías.');
    }
};

const subirExcel = async ({ plural, importado }) => {
    const input = porId(`file-${plural}`);
    const btn = porId(`btn-submit-${plural}`);
    if (input.files.length === 0 || btn.getAttribute('aria-busy') === 'true') return;

    const formData = new FormData();
    formData.append('archivoExcel', input.files[0]);

    const textoOriginal = btn.textContent;
    btn.textContent = 'Subiendo…';
    input.disabled = true;

    await trabajando(btn, async () => {
        try {
            // authFetch no pone Content-Type con un FormData y aplica las reglas de sesión (#26)
            const response = await authFetch(`/importacion/${plural}`, { method: 'POST', body: formData });
            const result = await response.json();

            if (response.ok) {
                const mensaje = plural === 'juegos' ? textoDeJuegosImportados(result) : 'Ya están en el catálogo.';
                mostrarNotificacion(importado, mensaje, false);
            } else {
                mostrarNotificacion('No se importó nada', textoDeImportacionFallida(response.status, result.message));
            }
        } catch {
            mostrarNotificacion(
                'No se importó nada',
                'No se pudo conectar con el servidor. Elige el archivo otra vez.'
            );
        }
    });

    btn.textContent = textoOriginal;
    input.disabled = false;
    // Siempre se vuelve a elegir: si la planilla cambió en el disco, el navegador ya no la deja enviar
    input.value = '';
    mostrarEleccion(plural);
};

const descargarArchivoExcel = async (endpoint, nombreArchivo) => {
    try {
        const res = await authFetch(endpoint);
        if (!res.ok) return mostrarNotificacion('Error', 'No se pudo generar la plantilla.');

        const url = window.URL.createObjectURL(await res.blob());
        const a = document.createElement('a');
        a.href = url;
        a.download = nombreArchivo;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.URL.revokeObjectURL(url);
    } catch (error) {
        mostrarNotificacion('Error', 'Fallo de conexión al descargar.');
        console.error(error);
    }
};
