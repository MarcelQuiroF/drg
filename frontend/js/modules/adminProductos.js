import { authFetch } from '../api.js';
import { crearSubida, reducirFoto } from '../fotos.js';
import { agregarMiniatura, escaparHTML, rutaImagen, mostrarNotificacion, trabajando } from '../utils.js';
import { pintarEtiquetaTamano, textoOpcionTamano, textoPrecio, textoPrecioCatalogo, colorSeguro } from '../tamanos.js';
import {
    DIFICULTADES,
    tipoDeCategoria,
    categoriasDelTipo,
    puedeCrearCategoria,
    etiquetasDelTipo,
    errorDeDescripcion,
    filtrarCatalogo,
    nombreArea,
    textoDeLoQueFalta,
    cuerpoDelFormulario
} from '../catalogoCampos.js';
import { prepararDialogo } from './dialogo.js';
import { accionTamano, marcarJuegos, resumenSeleccion } from '../seleccionJuegos.js';

const seleccion = new Set();

const SIN_CONEXION = 'Revisa la conexión a internet y vuelve a intentar.';

let allInventory = [];
let allCategories = [];
let selectedCategories = [];
let currentCategory = 'all';
let EDIT_ID = null;
let ITEM_PARA_TOGGLE = null;
let CATEGORIA_EDIT_ID = null;
// Tamaños de juego (#37): el precio de un juego sale de su tamaño
let allTamanos = [];
let TAMANO_EDIT_ID = null;

const porId = (id) => document.getElementById(id);
// Mientras algo se está guardando no se envía dos veces ni se cierra la ventana
const guardando = (dialogo) => dialogo.querySelector('[aria-busy="true"]') !== null;

export const initAdminProductos = async () => {
    seleccion.clear();
    allInventory = [];
    currentCategory = 'all';
    setupEventListeners();
    await cargarTodo();
};

const setupEventListeners = () => {
    document.querySelectorAll('.js-cats .filter-opt').forEach((opt) => {
        opt.onclick = () => {
            document.querySelectorAll('.js-cats .filter-opt').forEach((o) => {
                o.classList.toggle('active', o === opt);
                o.setAttribute('aria-pressed', String(o === opt));
            });
            currentCategory = opt.dataset.filter;
            if (currentCategory !== 'JUEGO') seleccion.clear();
            renderInventory();
        };
    });

    porId('productos-estado-filtro').onchange = () => renderInventory();
    porId('admin-search-input').oninput = () => renderInventory();
    porId('productos-reintentar').onclick = cargarTodo;
    porId('btn-nuevo-producto').onclick = () => openModal();
    porId('btn-tamanos').onclick = abrirPanelTamanos;

    porId('juegos-quitar').onclick = () => {
        seleccion.clear();
        renderInventory();
    };
    porId('juegos-asignar').onclick = abrirAsignacion;
    porId('asignar-tamano').onchange = actualizarConfirmacion;
    porId('asignar-confirmar').onclick = guardarAsignacion;

    for (const id of ['product-modal', 'categoria-modal', 'producto-estado-modal', 'tamanos-modal', 'asignar-modal']) {
        const dialogo = porId(id);
        prepararDialogo(dialogo, { puedeCerrar: () => !guardando(dialogo) });
    }

    porId('product-form').onsubmit = (e) => {
        e.preventDefault();
        handleSave();
    };
    porId('categoria-form').onsubmit = (e) => {
        e.preventDefault();
        guardarCategoria();
    };
    porId('tamano-form').onsubmit = (e) => {
        e.preventDefault();
        guardarTamano();
    };
    porId('btn-status-confirm').onclick = handleConfirmToggle;
    porId('btn-tamano-cancelar').onclick = () => limpiarFormularioTamano();

    document.querySelectorAll('input[name="que-es"]').forEach((radio) => {
        radio.onchange = () => {
            // Lo que faltaba en el otro tipo ya no vale
            porId('form-error-msg').textContent = '';
            mostrarSegunTipo();
        };
    });

    porId('category-tags').addEventListener('click', alClickEnEtiquetas);

    const buscador = porId('category-search-input');
    buscador.oninput = () => renderCategoryResults(buscador.value);
    // Enter aquí no guarda el producto a medio llenar
    buscador.onkeydown = (e) => {
        if (e.key === 'Enter') e.preventDefault();
    };
    porId('product-modal').addEventListener('click', (e) => {
        if (!e.target.closest('.producto-categorias')) porId('category-results').hidden = true;
    });

    const selector = porId('prod-foto');
    selector.onchange = () => {
        liberarVista();
        const archivo = selector.files[0];
        if (archivo) vistaLocal = URL.createObjectURL(archivo);
        mostrarFoto(imagenAnterior, vistaLocal);
    };
    porId('product-modal').onclose = liberarVista;
    porId('preview-img').onerror = () => mostrarFoto(null);
};

// Lo que se dice encima de la tabla, o en su lugar si no hay nada que mostrar
const avisar = (texto, { reintentar = false } = {}) => {
    const estado = porId('productos-estado-texto');
    if (!estado) return;
    estado.textContent = texto;
    estado.classList.toggle('error-descuentos', reintentar);
    porId('productos-reintentar').hidden = !reintentar;
};

// Pide una lista; el error lleva el mensaje del servidor, o el de la conexión
const pedirLista = async (url) => {
    let res;
    try {
        res = await authFetch(url);
    } catch {
        throw new Error(SIN_CONEXION);
    }
    if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.message ?? '');
    }
    return res.json();
};

const loadInventory = async () => {
    const [productos, juegos] = await Promise.all([pedirLista('/productos'), pedirLista('/juegos')]);
    const existentes = new Set(juegos.map((juego) => juego.id));
    for (const id of seleccion) if (!existentes.has(id)) seleccion.delete(id);
    // Primero los productos y después los juegos, cada grupo en el orden del servidor (por nombre)
    allInventory = [
        ...productos.map((p) => ({ ...p, type: 'producto', category: p.zona })),
        ...juegos.map((j) => ({ ...j, type: 'juego', category: 'JUEGO' }))
    ];
};

const loadTamanos = async () => {
    allTamanos = await pedirLista('/tamanos-juego');
};

// Géneros de juegos y categorías del menú comparten tabla y se separan por tipo (#216): se piden por
// separado con ?tipo= para que el selector nunca ofrezca una categoría que la API rechazaría con 400.
const loadCategories = async () => {
    const listas = await Promise.all(
        [true, false].map((esJuego) => pedirLista(`/categorias?tipo=${tipoDeCategoria(esJuego)}`))
    );
    allCategories = listas.flat();
};

// Trae lo que se pide y repinta la tabla. Si algo falla, lo dice en la pantalla y ofrece reintentar.
const recargar = async (...cargas) => {
    const fallo = (await Promise.allSettled(cargas.map((cargar) => cargar()))).find((r) => r.status === 'rejected');
    renderInventory();
    if (fallo) avisar(`No se pudo cargar la lista. ${fallo.reason.message}`, { reintentar: true });
};

const cargarTodo = () => recargar(loadCategories, loadTamanos, loadInventory);

const queEsElFormulario = () => document.querySelector('input[name="que-es"]:checked').value;
const esJuegoElFormulario = () => queEsElFormulario() === 'JUEGO';

const celda = (etiqueta, contenido, clase = '') => {
    const td = document.createElement('td');
    td.dataset.label = etiqueta;
    td.className = clase;
    td.append(contenido);
    return td;
};

const marca = (texto, clase) => {
    const small = document.createElement('small');
    small.className = clase;
    small.textContent = texto;
    return small;
};

const boton = (texto, clase, item, alTocar) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = clase;
    b.textContent = texto;
    b.setAttribute('aria-label', `${texto}: ${item.nombre}`);
    b.onclick = () => alTocar(b);
    return b;
};

const celdaTamano = (item) => {
    if (item.type !== 'juego' || !item.tamano) return celda('Tamaño', '—');
    const etiqueta = document.createElement('span');
    etiqueta.className = 'etiqueta-tamano';
    // Etiqueta de color del tamaño, como la del juego en el local (#37)
    pintarEtiquetaTamano(etiqueta, item.tamano);
    return celda('Tamaño', etiqueta);
};

// Un juego sin tamaño no es gratis (#419): no tiene precio ni se puede prestar
const celdaPrecio = (item) => {
    const sinTamano = item.type === 'juego' && item.precio == null;
    return celda('Precio', textoPrecioCatalogo(item), sinTamano ? 'monto producto-sin-tamano' : 'monto');
};

const fila = (item, soloJuegos, visibles) => {
    const nombre = celda(soloJuegos ? 'Juego' : 'Producto', '', 'clave');
    nombre.textContent = item.nombre;
    agregarMiniatura(nombre, item.imagen);
    if (soloJuegos) {
        const casilla = document.createElement('input');
        casilla.type = 'checkbox';
        casilla.setAttribute('aria-label', `Seleccionar ${item.nombre}`);
        casilla.checked = seleccion.has(item.id);
        casilla.onchange = () => {
            marcarJuegos(seleccion, [item], casilla.checked);
            actualizarBarra(visibles);
        };
        nombre.prepend(casilla);
    }
    const agotado = item.type === 'producto' && item.estado === false;
    if (agotado) nombre.append(' ', marca('Agotado', 'producto-agotado'));
    // Con "Mostrar: Todos" hay que distinguir lo desactivado
    if (!item.activado) nombre.append(' ', marca('Desactivado', 'producto-desactivado'));

    const acciones = celda('Acciones', '', 'productos-acciones');
    const editar = boton('Editar', 'btn-fila', item, () => openModal(item));
    editar.dataset.focoClave = `editar-${item.type}-${item.id}`;
    acciones.append(editar);
    if (item.type === 'producto') {
        const disponibilidad = boton(agotado ? 'Volver a vender' : 'Marcar agotado', 'btn-fila', item, (b) =>
            cambiarDisponibilidad(item, b)
        );
        disponibilidad.dataset.focoClave = `agotado-${item.id}`;
        acciones.append(disponibilidad);
    }
    const cambiar = boton(
        item.activado ? 'Anular' : 'Activar',
        item.activado ? 'btn-fila-texto peligro' : 'btn-fila-texto',
        item,
        () => abrirEstado(item)
    );
    cambiar.dataset.focoClave = `estado-${item.type}-${item.id}`;
    acciones.append(cambiar);

    const tr = document.createElement('tr');
    tr.append(nombre);
    if (!soloJuegos) tr.append(celda('Área', nombreArea(item.category)));
    tr.append(celdaTamano(item), celdaPrecio(item), acciones);
    return tr;
};

const renderInventory = () => {
    const filas = porId('productos-filas');
    if (!filas) return;

    const visibles = filtrarCatalogo(allInventory, {
        tipo: currentCategory,
        estado: porId('productos-estado-filtro').value,
        busqueda: porId('admin-search-input').value
    });
    const soloJuegos = currentCategory === 'JUEGO';
    porId('columna-nombre').textContent = soloJuegos ? 'Juego' : 'Producto';
    porId('columna-area').hidden = soloJuegos;
    porId('seleccion-juegos').hidden = !soloJuegos;
    if (soloJuegos) {
        actualizarBarra(visibles);
        porId('juegos-visibles').onchange = (evento) => {
            marcarJuegos(seleccion, visibles, evento.target.checked);
            renderInventory();
        };
    }
    filas.replaceChildren(...visibles.map((item) => fila(item, soloJuegos, visibles)));

    porId('productos-contenedor').hidden = visibles.length === 0;
    const buscando = porId('admin-search-input').value.trim() !== '';
    const sinNada = buscando ? 'Ningún producto coincide con la búsqueda.' : 'No hay productos para mostrar.';
    avisar(visibles.length === 0 ? sinNada : '');
};

const cambiarDisponibilidad = async (item, control) => {
    if (control.getAttribute('aria-busy') === 'true') return;
    await trabajando(control, async () => {
        try {
            const res = await authFetch(`/productos/${item.id}/disponibilidad`, {
                method: 'PUT',
                body: JSON.stringify({ disponible: item.estado === false })
            });
            if (!res.ok) {
                const err = await res.json().catch(() => ({}));
                mostrarNotificacion('Error', err.message || 'No se pudo cambiar la disponibilidad del producto.');
                return;
            }
            await recargar(loadInventory);
        } catch {
            mostrarNotificacion('Error', `No se pudo cambiar la disponibilidad del producto. ${SIN_CONEXION}`);
        }
    });
};

// El texto llega tal cual lo escribió la persona: se compara en minúsculas, pero "Crear" usa su ortografía
const renderCategoryResults = (texto) => {
    const term = texto.trim().toLowerCase();
    const resultados = porId('category-results');
    if (!term) {
        resultados.hidden = true;
        return;
    }

    const esJuego = esJuegoElFormulario();
    const delTipo = categoriasDelTipo(allCategories, esJuego);
    const filtradas = delTipo.filter(
        (c) => c.nombre.toLowerCase().includes(term) && !selectedCategories.find((sel) => sel.id === c.id)
    );
    // Si lo escrito no existe todavía, se ofrece crearla con el tipo del formulario (#220)
    // Una misma palabra puede ser género de juegos y categoría de productos: solo cuenta el tipo del formulario (#274)
    const nombreNuevo = texto.trim();
    const puedeCrear = puedeCrearCategoria(allCategories, esJuego, nombreNuevo);

    const opcionesHTML = filtradas
        .map((c) => {
            const editarHTML = botonEditarHTML(c);
            return `<div class="categoria-fila"><button type="button" class="categoria-opcion" data-id="${Number(c.id)}">${escaparHTML(c.nombre)}</button>${editarHTML}</div>`;
        })
        .join('');
    const sinNadaHTML = filtradas.length === 0 ? '<p class="categoria-vacia">Ninguna categoría se llama así.</p>' : '';
    const crearHTML = puedeCrear
        ? `<button type="button" class="categoria-opcion" data-crear="${escaparHTML(nombreNuevo)}"><i class="fa-solid fa-plus"></i> Crear la categoría «${escaparHTML(nombreNuevo)}»</button>`
        : '';
    resultados.innerHTML = sinNadaHTML + opcionesHTML + crearHTML;

    resultados.querySelectorAll('.categoria-opcion').forEach((opcion) => {
        opcion.onclick = (evento) => {
            // La opción desaparece al elegirla: que el clic no llegue a la ventana como si fuera fuera del selector
            evento.stopPropagation();
            if (opcion.dataset.crear !== undefined) return crearCategoria(opcion.dataset.crear);
            addCategoryTag(delTipo.find((c) => c.id === Number(opcion.dataset.id)));
        };
    });
    resultados.querySelectorAll('[data-editar-categoria]').forEach((lapiz) => {
        lapiz.onclick = () => editarCategoria(Number(lapiz.dataset.editarCategoria));
    });
    resultados.hidden = false;
};

// Crea la categoría con el tipo del formulario: JUEGO desde un juego, PRODUCTO desde un producto (#220)
const crearCategoria = async (nombre) => {
    const esJuego = esJuegoElFormulario();
    const tipo = tipoDeCategoria(esJuego);
    const errorEl = porId('form-error-msg');
    errorEl.textContent = '';
    try {
        const res = await authFetch('/categorias', { method: 'POST', body: JSON.stringify({ nombre, tipo }) });
        if (res.ok) {
            const creada = await res.json();
            const categoria = { ...creada, tipo: creada.tipo ?? tipo };
            allCategories.push(categoria);
            addCategoryTag(categoria);
        } else {
            const err = await res.json().catch(() => ({}));
            errorEl.textContent = err.message || 'No se pudo crear la categoría.';
        }
    } catch {
        errorEl.textContent = `No se pudo crear la categoría. ${SIN_CONEXION}`;
    }
};

function botonEditarHTML(categoria) {
    return `<button type="button" data-editar-categoria="${Number(categoria.id)}" aria-label="Cambiar el nombre de ${escaparHTML(categoria.nombre)}" title="Cambiar el nombre de la categoría"><i class="fa-solid fa-pen"></i></button>`;
}

// El nombre se cambia en una ventana propia, encima de la del producto (#448)
function editarCategoria(id) {
    const categoria = allCategories.find((c) => c.id === id);
    if (!categoria) return;
    CATEGORIA_EDIT_ID = id;
    const de = categoria.tipo === 'JUEGO' ? 'juegos' : 'productos';
    porId('categoria-ayuda').textContent = `Cambia en todos los ${de} que la tienen.`;
    porId('categoria-nombre').value = categoria.nombre;
    porId('categoria-error').textContent = '';
    porId('categoria-modal').showModal();
}

const guardarCategoria = async () => {
    const dialogo = porId('categoria-modal');
    if (guardando(dialogo)) return;
    const categoria = allCategories.find((c) => c.id === CATEGORIA_EDIT_ID);
    const errorEl = porId('categoria-error');
    const nombre = porId('categoria-nombre').value.trim();
    if (nombre === categoria.nombre) return dialogo.close();
    errorEl.textContent = nombre ? '' : 'Falta el nombre.';
    if (!nombre) return;

    const guardado = await trabajando(porId('btn-categoria-guardar'), () =>
        enviar(`/categorias/${categoria.id}`, 'PUT', { nombre }, errorEl)
    );
    if (!guardado) return;

    categoria.nombre = nombre;
    selectedCategories = selectedCategories.map((c) => (c.id === categoria.id ? categoria : c));
    renderTags();
    porId('category-search-input').value = '';
    porId('category-results').hidden = true;
    dialogo.close();
    // Los ítems de la pantalla traen su propia copia de las categorías: se vuelve a pedir el inventario
    await recargar(loadInventory);
};

const addCategoryTag = (categoria) => {
    selectedCategories.push(categoria);
    porId('category-search-input').value = '';
    porId('category-results').hidden = true;
    renderTags();
};

const removeCategoryTag = (id) => {
    selectedCategories = selectedCategories.filter((c) => c.id !== id);
    renderTags();
};

const renderTags = () => {
    porId('category-tags').innerHTML = selectedCategories
        .map((c) => {
            const editarHTML = botonEditarHTML(c);
            return `<span class="tag">${escaparHTML(c.nombre)}${editarHTML}<button type="button" data-quitar-categoria="${Number(c.id)}" aria-label="Quitar ${escaparHTML(c.nombre)}"><i class='fa-solid fa-xmark'></i></button></span>`;
        })
        .join('');
};

// Un solo oyente para el lápiz y la "x" de las etiquetas: la CSP no deja manejadores onclick="…" en el HTML (#179).
// Se pone al cargar la pantalla (no al importar el módulo), cuando el HTML de las etiquetas ya existe (#276).
const alClickEnEtiquetas = (evento) => {
    const editar = evento.target.closest('[data-editar-categoria]');
    if (editar) return editarCategoria(Number(editar.dataset.editarCategoria));
    const quitar = evento.target.closest('[data-quitar-categoria]');
    if (quitar) removeCategoryTag(Number(quitar.dataset.quitarCategoria));
};

// ¿Qué es?: cocina y cafetería piden precio; un juego pide su tamaño y sus datos
const mostrarSegunTipo = () => {
    const esJuego = esJuegoElFormulario();
    const dialogo = porId('product-modal');
    dialogo.classList.toggle('es-juego', esJuego);
    dialogo.querySelectorAll('.solo-juego').forEach((el) => (el.hidden = !esJuego));
    dialogo.querySelectorAll('.solo-producto').forEach((el) => (el.hidden = esJuego));
    porId('prod-nombre').placeholder = esJuego ? 'Ej.: Catan' : 'Ej.: Pizza napolitana';
    porId('prod-descripcion').placeholder = esJuego ? 'Ej.: de qué trata' : 'Ej.: los ingredientes';
    // Las categorías de un tipo no sirven para el otro: se quitan las que ya no corresponden
    selectedCategories = etiquetasDelTipo(selectedCategories, esJuego);
    porId('category-results').hidden = true;
    renderTags();
};

let vistaLocal;
let imagenAnterior;
function liberarVista() {
    if (vistaLocal) URL.revokeObjectURL(vistaLocal);
    vistaLocal = null;
}

const subirFoto = crearSubida(async (archivo) => {
    const body = new FormData();
    let foto;
    try {
        foto = await reducirFoto(archivo);
    } catch {
        throw new Error('No se pudo leer la foto. Elige una imagen JPG, PNG o WebP válida.');
    }
    if (!foto) throw new Error('No se pudo reducir la foto. Prueba con otra imagen.');
    body.append('foto', foto, foto.type === 'image/webp' ? 'foto.webp' : 'foto.jpg');
    const res = await authFetch('/fotos', { method: 'POST', body }).catch(() => null);
    const datos = await res?.json().catch(() => null);
    if (!res?.ok || !datos?.imagen?.startsWith('/fotos/'))
        throw new Error(datos?.message || 'No se pudo subir la foto. Vuelve a intentarlo.');
    return datos.imagen;
});

const mostrarFoto = (imagen, local) => {
    const ruta = local || rutaImagen(imagen, '');
    const foto = porId('preview-img');
    foto.hidden = !ruta;
    porId('sin-foto').hidden = Boolean(ruta);
    if (ruta) foto.src = ruta;
    else foto.removeAttribute('src');
};

const openModal = (item = null) => {
    EDIT_ID = item ? item.id : null;
    selectedCategories = (item?.Categoria ?? item?.Categorias ?? []).map(
        (c) => allCategories.find((categoria) => categoria.id === c.id) ?? c
    );
    const juego = item?.type === 'juego' ? item : null;

    porId('form-title').textContent = item ? `Editar ${item.nombre}` : 'Agregar producto';
    porId('form-error-msg').textContent = '';
    porId('prod-nombre').value = item?.nombre ?? '';
    porId('prod-activado').value = String(item ? Boolean(item.activado) : true);
    porId('prod-descripcion').value = item?.descripcion ?? '';
    porId('prod-precio').value = item?.type === 'producto' ? item.precio : '';
    porId('prod-jug-min').value = juego?.jugadores_min ?? 1;
    porId('prod-jug-max').value = juego?.jugadores_max ?? 4;
    porId('prod-tiempo').value = juego?.tiempo_partida ?? 30;
    porId('prod-tiempo-min').value = juego?.tiempo_partida_min ?? '';
    porId('prod-edad-minima').value = juego?.edad_minima ?? '';
    porId('prod-enlace').value = juego?.enlace ?? '';
    porId('category-search-input').value = '';
    renderSelectorTamano(juego?.tamano_id ?? null);
    renderSelectorDificultad(juego?.dificultad);
    liberarVista();
    porId('prod-foto').value = '';
    imagenAnterior = item?.imagen;
    mostrarFoto(imagenAnterior);

    // Un juego no se puede convertir en producto ni al revés
    const elegido = juego ? 'JUEGO' : (item?.zona ?? 'COCINA');
    document.querySelectorAll('input[name="que-es"]').forEach((radio) => {
        radio.checked = radio.value === elegido;
        radio.disabled = item !== null && (radio.value === 'JUEGO') !== Boolean(juego);
    });
    mostrarSegunTipo();

    porId('product-modal').showModal();
    porId('product-modal').querySelector('.ventana-cuerpo').scrollTop = 0;
};

// Envía un cambio. Devuelve true si se guardó; si no, escribe por qué en `errorEl`
const enviar = async (url, method, data, errorEl) => {
    try {
        const res = await authFetch(url, { method, body: JSON.stringify(data) });
        if (res.ok) return true;
        const err = await res.json().catch(() => ({}));
        errorEl.textContent = err.message || 'No se pudo guardar.';
    } catch {
        errorEl.textContent = `No se pudo guardar. ${SIN_CONEXION}`;
    }
    return false;
};

const handleSave = async () => {
    const dialogo = porId('product-modal');
    if (guardando(dialogo)) return;

    const datos = {
        queEs: queEsElFormulario(),
        activado: porId('prod-activado').value === 'true',
        nombre: porId('prod-nombre').value,
        precio: porId('prod-precio').value,
        tamano: porId('prod-tamano').value,
        jugadoresMin: porId('prod-jug-min').value,
        jugadoresMax: porId('prod-jug-max').value,
        duracion: porId('prod-tiempo').value,
        tiempoMinimo: porId('prod-tiempo-min').value,
        edadMinima: porId('prod-edad-minima').value,
        dificultad: porId('prod-dificultad').value,
        enlace: porId('prod-enlace').value,
        descripcion: porId('prod-descripcion').value,
        categorias: selectedCategories.map((c) => c.id)
    };
    const esJuego = datos.queEs === 'JUEGO';
    const errorEl = porId('form-error-msg');
    errorEl.textContent = textoDeLoQueFalta(esJuego, datos) || errorDeDescripcion(datos.descripcion) || '';
    if (errorEl.textContent) return;

    const endpoint = esJuego ? '/juegos' : '/productos';
    const url = EDIT_ID ? `${endpoint}/${EDIT_ID}` : endpoint;
    const selector = porId('prod-foto');
    const guardado = await trabajando(porId('btn-guardar'), async () => {
        selector.disabled = true;
        try {
            const archivo = selector.files[0];
            if (archivo) datos.imagen = await subirFoto(archivo);
            return await enviar(url, EDIT_ID ? 'PUT' : 'POST', cuerpoDelFormulario(datos, EDIT_ID !== null), errorEl);
        } catch (error) {
            errorEl.textContent = error.message;
            return false;
        } finally {
            selector.disabled = false;
        }
    });
    if (guardado) {
        dialogo.close();
        await recargar(loadInventory);
    }
};

const abrirEstado = (item) => {
    ITEM_PARA_TOGGLE = item;
    const accion = item.activado ? 'Anular' : 'Activar';
    porId('producto-estado-titulo').textContent = `${accion} ${item.nombre}`;
    porId('producto-estado-mensaje').textContent = item.activado
        ? 'Deja de salir al tomar pedidos. No se borra: lo puedes activar cuando quieras.'
        : 'Vuelve a salir al tomar pedidos.';
    porId('producto-estado-error').textContent = '';
    porId('btn-status-confirm').textContent = accion;
    porId('producto-estado-modal').showModal();
};

const handleConfirmToggle = async () => {
    const dialogo = porId('producto-estado-modal');
    if (guardando(dialogo)) return;

    const errorEl = porId('producto-estado-error');
    errorEl.textContent = '';
    const endpoint = ITEM_PARA_TOGGLE.type === 'producto' ? '/productos' : '/juegos';
    // El 409 de "ya hay uno activo con ese nombre" llega aquí con su mensaje
    const guardado = await trabajando(porId('btn-status-confirm'), () =>
        enviar(`${endpoint}/${ITEM_PARA_TOGGLE.id}`, 'PUT', { activado: !ITEM_PARA_TOGGLE.activado }, errorEl)
    );
    if (guardado) {
        dialogo.close();
        await recargar(loadInventory);
    }
};

// ---------------------------------------------------------------------------------------------
// Tamaños de juego (#37, RF-57). D3: se administran aquí, en una ventana del catálogo. El nombre va con
// textContent y el color con style.backgroundColor después de validarlo (tamanos.js): nunca en innerHTML.

// Selector del formulario de juego: los tamaños activos ("Mediano · Bs 15.00")
const renderSelectorTamano = (tamanoIdActual, select = porId('prod-tamano')) => {
    select.replaceChildren();

    const vacia = document.createElement('option');
    vacia.value = '';
    vacia.textContent = allTamanos.some((t) => t.activo)
        ? 'Elige un tamaño'
        : 'Primero crea un tamaño (botón Tamaños de juego)';
    select.appendChild(vacia);

    allTamanos
        .filter((t) => t.activo || t.id === tamanoIdActual)
        .forEach((t) => {
            const opcion = document.createElement('option');
            opcion.value = String(t.id);
            opcion.textContent = textoOpcionTamano(t);
            select.appendChild(opcion);
        });
    select.value = tamanoIdActual ? String(tamanoIdActual) : '';
};

function actualizarBarra(visibles) {
    const { todos, algunos, texto } = resumenSeleccion(seleccion, visibles);
    const casilla = porId('juegos-visibles');
    casilla.checked = todos;
    casilla.indeterminate = algunos;
    casilla.disabled = !visibles.length;
    porId('juegos-resumen').textContent = texto;
    porId('juegos-quitar').disabled = !seleccion.size;
    porId('juegos-asignar').disabled = !seleccion.size;
}

function abrirAsignacion() {
    renderSelectorTamano(null, porId('asignar-tamano'));
    const juegos = allInventory.filter((item) => item.type === 'juego' && seleccion.has(item.id));
    const lista = porId('asignar-lista');
    lista.replaceChildren();
    for (const juego of juegos) {
        const linea = document.createElement('li');
        linea.textContent = juego.nombre;
        lista.append(linea);
    }
    actualizarConfirmacion();
    porId('asignar-modal').showModal();
    lista.scrollTop = 0;
}

function actualizarConfirmacion() {
    const tamano = allTamanos.find((t) => t.id === Number(porId('asignar-tamano').value));
    const boton = porId('asignar-confirmar');
    boton.textContent = accionTamano(tamano, seleccion.size);
    boton.disabled = !tamano;
    porId('asignar-motivo').hidden = Boolean(tamano);
    porId('asignar-error').textContent = '';
}

async function guardarAsignacion() {
    const dialogo = porId('asignar-modal');
    const selector = porId('asignar-tamano');
    if (guardando(dialogo) || !selector.value) return;
    const datos = { ids: [...seleccion], tamano_id: Number(selector.value) };
    selector.disabled = true;
    const error = porId('asignar-error');
    error.textContent = '';
    const guardado = await trabajando(porId('asignar-confirmar'), () =>
        enviar('/juegos/tamano', 'PATCH', datos, error)
    );
    selector.disabled = false;
    if (guardado) {
        seleccion.clear();
        dialogo.close();
        renderInventory();
        await recargar(loadInventory);
    }
}

// Selector de dificultad del formulario de juego: la vacía es "por confirmar" (#220)
const renderSelectorDificultad = (actual) => {
    const select = porId('prod-dificultad');
    select.replaceChildren();
    const vacia = document.createElement('option');
    vacia.value = '';
    vacia.textContent = 'Por confirmar';
    select.appendChild(vacia);
    DIFICULTADES.forEach((d) => {
        const opcion = document.createElement('option');
        opcion.value = d.valor;
        opcion.textContent = d.etiqueta;
        select.appendChild(opcion);
    });
    select.value = actual || '';
};

const mostrarErrorTamano = (mensaje) => {
    porId('tamano-error-msg').textContent = mensaje || '';
};

const limpiarFormularioTamano = (tamano = null) => {
    TAMANO_EDIT_ID = tamano ? tamano.id : null;
    porId('tamano-form-titulo').textContent = tamano ? `Editar ${tamano.nombre}` : 'Agregar otro tamaño';
    porId('tamano-nombre').value = tamano ? tamano.nombre : '';
    porId('tamano-precio').value = tamano ? Number(tamano.precio).toFixed(2) : '';
    // <input type="color"> trabaja en minúsculas; un color inválido vuelve al gris por defecto
    porId('tamano-color').value = (colorSeguro(tamano?.color) || '#9E9E9E').toLowerCase();
    porId('btn-tamano-guardar').textContent = tamano ? 'Guardar tamaño' : 'Agregar';
    porId('btn-tamano-cancelar').hidden = !tamano;
    document.querySelectorAll('.tamano-fila').forEach((li) => {
        li.classList.toggle('editando', Number(li.dataset.id) === TAMANO_EDIT_ID);
    });
    mostrarErrorTamano('');
};

const renderListaTamanos = () => {
    const lista = porId('tamanos-lista');
    if (allTamanos.length === 0) {
        const vacio = document.createElement('li');
        vacio.textContent = 'Todavía no hay tamaños.';
        lista.replaceChildren(vacio);
        return;
    }

    lista.replaceChildren(
        ...allTamanos.map((t) => {
            const li = document.createElement('li');
            li.className = t.activo ? 'tamano-fila' : 'tamano-fila inactivo';
            li.dataset.id = t.id;
            const etiqueta = document.createElement('span');
            etiqueta.className = 'etiqueta-tamano';
            pintarEtiquetaTamano(etiqueta, t);
            const precio = document.createElement('span');
            precio.className = 'tamano-precio';
            precio.textContent = textoPrecio(t.precio);
            const editar = boton('Editar', 'btn-fila', t, () => {
                limpiarFormularioTamano(t);
                porId('tamano-nombre').focus();
            });
            const activo = boton(
                t.activo ? 'Desactivar' : 'Activar',
                t.activo ? 'btn-fila-texto peligro' : 'btn-fila-texto',
                t,
                (b) => cambiarActivoTamano(t, b)
            );
            li.append(etiqueta, precio, editar, activo);
            return li;
        })
    );
};

const abrirPanelTamanos = async () => {
    const dialogo = porId('tamanos-modal');
    porId('tamanos-lista').replaceChildren();
    limpiarFormularioTamano();
    dialogo.showModal();
    await recargarTamanos();
};

// La lista de la ventana y las etiquetas y precios de la tabla
const recargarTamanos = async () => {
    try {
        await loadTamanos();
        renderListaTamanos();
    } catch (error) {
        mostrarErrorTamano(`No se pudieron cargar los tamaños. ${error.message}`);
        return;
    }
    await recargar(loadInventory);
};

// 409: nombre repetido o tamaño con juegos (D1); 400: dato inválido. El mensaje lo da la API.
const guardarTamano = async () => {
    const dialogo = porId('tamanos-modal');
    if (guardando(dialogo)) return;

    const nombre = porId('tamano-nombre').value.trim();
    const precio = porId('tamano-precio').value;
    mostrarErrorTamano(textoDeLoQueFalta(false, { nombre, precio }));
    if (!nombre || precio === '') return;

    const datos = { nombre, precio: Number(precio), color: porId('tamano-color').value.toUpperCase() };
    const url = TAMANO_EDIT_ID ? `/tamanos-juego/${TAMANO_EDIT_ID}` : '/tamanos-juego';
    const guardado = await trabajando(porId('btn-tamano-guardar'), () =>
        enviar(url, TAMANO_EDIT_ID ? 'PUT' : 'POST', datos, porId('tamano-error-msg'))
    );
    if (guardado) {
        limpiarFormularioTamano();
        await recargarTamanos();
    }
};

const cambiarActivoTamano = async (tamano, control) => {
    if (guardando(porId('tamanos-modal'))) return;
    mostrarErrorTamano('');
    const guardado = await trabajando(control, () =>
        enviar(`/tamanos-juego/${tamano.id}`, 'PUT', { activo: !tamano.activo }, porId('tamano-error-msg'))
    );
    if (guardado) await recargarTamanos();
};
