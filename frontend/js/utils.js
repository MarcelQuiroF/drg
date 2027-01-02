export const productoDisponible = (producto) => producto.activado === true && producto.estado !== false;

// Escapa un dato para insertarlo en HTML (contenido o atributo entre comillas). Todo texto que
// venga de la API (nombres, comentarios, teléfonos…) pasa por aquí antes de ir a innerHTML: si
// no, un nombre como <img src=x onerror=…> se ejecuta en la sesión de otro usuario (XSS, #23).
// La regla de ESLint de eslint.config.js obliga a usarla en las plantillas de innerHTML.
const ENTIDADES_HTML = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };

export const escaparHTML = (valor) => String(valor ?? '').replace(/[&<>"']/g, (c) => ENTIDADES_HTML[c]);

// Devuelve la URL si es http o https, o null. Evita abrir un enlace guardado como
// "javascript:…", que correría código en la página que lo abre (#23).
export const urlSegura = (valor) => {
    if (typeof valor !== 'string' || valor.trim() === '') return null;
    try {
        const url = new URL(valor.trim());
        return url.protocol === 'http:' || url.protocol === 'https:' ? url.href : null;
    } catch {
        return null;
    }
};

// Fechas y horas en la zona del negocio (#27), la misma que usa el servidor. Se fija la zona en
// lugar de usar la del navegador para que un celular o una PC mal configurados no cambien el día.
// No usar toISOString().split('T')[0]: da la fecha en UTC y en Bolivia desde las 20:00 ya es
// mañana.
export const ZONA_HORARIA = 'America/La_Paz';

const partesLocales = (fecha) => {
    const formato = new Intl.DateTimeFormat('en-US', {
        timeZone: ZONA_HORARIA,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23'
    });
    return Object.fromEntries(formato.formatToParts(new Date(fecha)).map((p) => [p.type, p.value]));
};

// 'YYYY-MM-DD' (el formato de <input type="date">) del día en Bolivia. Por defecto, hoy.
export const fechaLocalISO = (fecha = new Date()) => {
    const p = partesLocales(fecha);
    return `${p.year}-${p.month}-${p.day}`;
};

// 'HH:mm' (el formato de <input type="time">) de la hora en Bolivia.
export const horaLocal = (fecha = new Date()) => {
    const p = partesLocales(fecha);
    return `${p.hour}:${p.minute}`;
};

// Suma (o resta) días a una fecha 'YYYY-MM-DD'. Se calcula sobre la fecha, no sobre la hora,
// así que no lo afectan la zona horaria ni la hora del día.
export const sumarDias = (fechaISO, dias) => {
    const [anio, mes, dia] = fechaISO.split('-').map(Number);
    return new Date(Date.UTC(anio, mes - 1, dia + dias)).toISOString().slice(0, 10);
};

// Cómo se escriben en pantalla el dinero, las cantidades, las fechas y el rol (#428). Un solo lugar, para que
// la caja y el celular digan lo mismo. El papel de la comanda tiene su propio formato y no usa estas funciones.
// La hora en pantalla es horaLocal ('17:32').

// '30/12/2026', desde un 'AAAA-MM-DD' (una fecha sin hora) o desde un instante
export const textoFecha = (valor) => {
    const dia = /^\d{4}-\d{2}-\d{2}$/.test(valor) ? valor : fechaLocalISO(valor);
    return dia.split('-').reverse().join('/');
};

// '30/12/2026 17:32'
export const textoFechaHora = (instante) => `${textoFecha(instante)} ${horaLocal(instante)}`;

// 'Hoy', 'Mañana' o la fecha, según el día de Bolivia en `ahora`
export const diaRelativo = (instante, ahora = new Date()) => {
    const dia = fechaLocalISO(instante);
    const hoy = fechaLocalISO(ahora);
    if (dia === hoy) return 'Hoy';
    return dia === sumarDias(hoy, 1) ? 'Mañana' : textoFecha(dia);
};

// 'Bs 104.40'. Lo que se resta lleva el signo delante: '− Bs 11.60'
export const textoDinero = (valor) => `Bs ${Number(valor ?? 0).toFixed(2)}`;

// '2 × Cappuccino'
export const textoCantidad = (cantidad, nombre) => `${cantidad} × ${nombre}`;

const ROLES = Object.freeze({
    MESERO: 'Mesero',
    CAJERO: 'Cajero',
    ADMIN: 'Administrador',
    COCINA: 'Cocina',
    CAFETERIA: 'Cafetería'
});

// El nombre de un rol para mostrar; uno desconocido sale como viene
export const nombreRol = (rol) => ROLES[rol] ?? rol ?? '';

let intervaloGlobal = null;

export const iniciarAutoRefresco = (callback, segundos = 30) => {
    detenerAutoRefresco();

    console.log(`[Sistema] Auto-refresco activado cada ${segundos}s`);
    intervaloGlobal = setInterval(async () => {
        console.log('[Sistema] Sincronizando datos...');
        await callback();
    }, segundos * 1000);
};

export const detenerAutoRefresco = () => {
    if (intervaloGlobal) {
        clearInterval(intervaloGlobal);
        intervaloGlobal = null;
        console.log('[Sistema] Auto-refresco desactivado.');
    }
};

// Cuenta las pantallas pedidas: si se piden dos seguidas, solo se pinta la última (#580)
let PEDIDO_PAGINA = 0;

const avisoDeCarga = () => {
    const aviso = document.createElement('p');
    aviso.className = 'texto-centrado';
    aviso.setAttribute('role', 'alert');
    aviso.textContent = 'No se pudo cargar la pantalla. Revisa la conexión y vuelve a intentarlo desde el menú.';
    return aviso;
};

// Pide una pantalla y la pinta en #cuerpo, salvo que después se haya pedido otra. `alPintar` corre justo después de
// pintar, sin nada en medio. Devuelve si se pintó. Toda pantalla que vaya a #cuerpo pasa por aquí.
export const pintarPagina = async (rutaHTML, alPintar) => {
    const pedido = ++PEDIDO_PAGINA;
    const cuerpo = document.getElementById('cuerpo');
    let html;
    try {
        const res = await fetch(rutaHTML);
        // Sin esto, la página de error del servidor se pintaría como si fuera la pantalla
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        html = await res.text();
    } catch (error) {
        if (pedido !== PEDIDO_PAGINA) return false;
        console.error('Error cargando HTML:', error);
        // No queda la pantalla anterior: el menú ya marca la que se pidió
        cuerpo.replaceChildren(avisoDeCarga());
        delete document.body.dataset.vista;
        return false;
    }
    if (pedido !== PEDIDO_PAGINA) return false;

    cuerpo.innerHTML = html;
    // El nombre de la vista (productos, admin-productos…) deja que las hojas de css/vistas/ pisen
    // clases compartidas solo mientras esa vista está activa, sin afectar a las demás.
    document.body.dataset.vista = rutaHTML.split('/').pop().replace('.html', '');
    alPintar?.();
    return true;
};

export const cargarHTML = (rutaHTML, callback) => {
    detenerAutoRefresco();
    console.log(`[Navegación] Limpiando procesos para cargar: ${rutaHTML}`);
    pintarPagina(rutaHTML, callback).catch((err) => console.error('Error iniciando la pantalla:', err));
};

export const activarMenu = (id) => {
    document.querySelectorAll('.menu-item, .menu-link').forEach((i) => i.classList.remove('active'));
    const item = document.getElementById(id);
    if (item) {
        item.classList.add('active');
        const parent = item.closest('.menu-item');
        if (parent) parent.classList.add('active');
    }
};

export const mostrarNotificacion = (titulo, mensaje, esError = true) => {
    const modal = document.getElementById('notification-modal');
    const overlay = document.getElementById('modal-overlay');
    const titleEl = document.getElementById('notification-title');
    const msgEl = document.getElementById('notification-message');

    if (titleEl) {
        titleEl.textContent = titulo;
        titleEl.classList.toggle('titulo-error', esError);
        titleEl.classList.toggle('titulo-exito', !esError);
    }
    if (msgEl) msgEl.textContent = mensaje;

    if (modal && overlay) {
        modal.classList.remove('custom-modal-hidden');
        modal.classList.add('custom-modal-visible');
        overlay.classList.remove('modal-overlay-hidden');
        overlay.classList.add('modal-overlay-visible');
    }
};

export const cerrarNotificacion = () => {
    const modal = document.getElementById('notification-modal');
    const overlay = document.getElementById('modal-overlay');

    if (modal) {
        modal.classList.remove('custom-modal-visible');
        modal.classList.add('custom-modal-hidden');
    }

    const algunModalAbierto = document.querySelector('.custom-modal-visible');
    if (!algunModalAbierto && overlay) {
        overlay.classList.remove('modal-overlay-visible');
        overlay.classList.add('modal-overlay-hidden');
    }
};

// Fotos de productos y juegos (#96): el POS y el panel comparten la carpeta de imágenes.
// assets/productos/ queda solo para las imágenes por defecto.
export const CARPETA_IMAGENES = '../assets/imagenes/';

export function agregarMiniatura(elemento, imagen) {
    if (!imagen?.startsWith('/fotos/')) return;
    const foto = document.createElement('img');
    foto.alt = '';
    foto.width = 40;
    foto.height = 40;
    foto.loading = 'lazy';
    foto.className = 'miniatura';
    foto.onerror = () => foto.remove();
    foto.src = imagen;
    elemento.prepend(foto);
}

// Acepta nombres de archivo del catálogo, rutas y URL externas.
export function rutaImagen(imagen, porDefecto) {
    const valor = String(imagen ?? '').trim();
    if (!valor) return porDefecto;
    // Imagen antigua en data:, URL externa o ruta ya armada: se usa tal cual
    if (/^(data:image\/|https?:\/\/)/i.test(valor) || valor.startsWith('.') || valor.startsWith('/')) return valor;
    // Un nombre de archivo: va a la carpeta de fotos (codificado por si tiene espacios)
    return CARPETA_IMAGENES + encodeURIComponent(valor);
}

// Mientras dura la tarea, el botón muestra que está trabajando (rediseño, accesibilidad.css). Solo es aspecto:
// no cambia qué hace la tarea ni sus errores.
export const trabajando = async (boton, tarea) => {
    boton?.setAttribute('aria-busy', 'true');
    try {
        return await tarea();
    } finally {
        boton?.removeAttribute('aria-busy');
    }
};

/**
 * Cómo se escribe una mesa (#521): por su número, nunca por su nombre ni su id. La `etiqueta` la manda el servidor y
 * agrega el piso cuando el número se repite; sin ella (datos guardados de antes) queda "Mesa 1".
 */
export const textoMesa = (mesa, sinMesa = 'Sin mesa') => mesa?.etiqueta ?? numeroDeMesa(mesa, sinMesa);

/** "Mesa 1", para las listas que ya dicen el piso al lado */
export const numeroDeMesa = (mesa, sinMesa = 'Sin mesa') => (mesa?.numero != null ? `Mesa ${mesa.numero}` : sinMesa);
