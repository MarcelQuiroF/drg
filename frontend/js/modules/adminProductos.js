import { authFetch } from '../api.js';
import { escaparHTML, rutaImagen, mostrarNotificacion } from '../utils.js';
import { pintarEtiquetaTamano, textoOpcionTamano, textoPrecio, textoPrecioCatalogo, colorSeguro } from '../tamanos.js';
import {
    DIFICULTADES,
    tipoDeCategoria,
    categoriasDelTipo,
    puedeCrearCategoria,
    etiquetasDelTipo,
    camposNuevosDeJuego,
    camposNuevosDeProducto,
    errorDeDescripcion
} from '../catalogoCampos.js';

let allInventory = [];
let allCategories = [];
let selectedCategories = [];
let currentCategory = 'all';
let currentStatus = 'active';
let searchStr = '';
let EDIT_ID = null;
let ITEM_PARA_TOGGLE = null;
// Tamaños de juego (#37): el precio de un juego sale de su tamaño
let allTamanos = [];
let TAMANO_EDIT_ID = null;

export const initAdminProductos = async () => {
    await loadCategories();
    await loadTamanos();
    await loadInventory();
    setupEventListeners();
};

const setupEventListeners = () => {
    document.querySelectorAll('.js-cats .filter-opt').forEach((opt) => {
        opt.onclick = () => {
            document.querySelectorAll('.js-cats .filter-opt').forEach((o) => o.classList.remove('active'));
            opt.classList.add('active');
            currentCategory = opt.dataset.filter;
            renderInventory();
        };
    });

    document.querySelectorAll('.js-stats .filter-opt').forEach((opt) => {
        opt.onclick = () => {
            document.querySelectorAll('.js-stats .filter-opt').forEach((o) => o.classList.remove('active'));
            opt.classList.add('active');
            currentStatus = opt.dataset.status;
            renderInventory();
        };
    });

    const searchInput = document.getElementById('admin-search-input');
    if (searchInput) {
        searchInput.oninput = (e) => {
            searchStr = e.target.value.toLowerCase();
            renderInventory();
        };
    }

    const btnNuevo = document.getElementById('btn-nuevo-producto');
    if (btnNuevo) btnNuevo.onclick = () => openModal();

    document.getElementById('close-modal')?.addEventListener('click', closeAllModals);
    document.getElementById('close-status-modal')?.addEventListener('click', closeAllModals);
    document.getElementById('btn-cancelar')?.addEventListener('click', closeAllModals);
    document.getElementById('modal-overlay')?.addEventListener('click', closeAllModals);
    document.getElementById('btn-guardar')?.addEventListener('click', handleSave);
    document.getElementById('btn-status-confirm')?.addEventListener('click', handleConfirmToggle);

    const selectZona = document.getElementById('prod-zona');
    if (selectZona) {
        selectZona.onchange = (e) => {
            const esJuego = e.target.value === 'JUEGO';
            const gameFields = document.getElementById('game-only-fields');
            if (gameFields) {
                gameFields.style.display = esJuego ? 'flex' : 'none';
            }
            // Dificultad, edad mínima y tiempo mínimo (#220): solo de los juegos
            const camposExtra = document.getElementById('game-only-fields-extra');
            if (camposExtra) camposExtra.style.display = esJuego ? 'flex' : 'none';
            // Las categorías de un tipo no sirven para el otro: se quitan las que ya no corresponden
            selectedCategories = etiquetasDelTipo(selectedCategories, esJuego);
            renderTags();
            // Un juego no tiene precio propio: se elige su tamaño (#37)
            const grupoPrecio = document.getElementById('grupo-precio');
            if (grupoPrecio) grupoPrecio.style.display = esJuego ? 'none' : '';
            const grupoEnlace = document.getElementById('grupo-enlace');
            grupoEnlace.style.display = esJuego ? '' : 'none';
            document.getElementById('prod-enlace').disabled = !esJuego;
            const grupoTamano = document.getElementById('grupo-tamano');
            if (grupoTamano) grupoTamano.style.display = esJuego ? '' : 'none';
        };
    }

    document.getElementById('btn-tamanos')?.addEventListener('click', abrirPanelTamanos);
    document.getElementById('close-tamanos-modal')?.addEventListener('click', closeAllModals);
    document.getElementById('btn-tamano-guardar')?.addEventListener('click', guardarTamano);
    document.getElementById('btn-tamano-cancelar')?.addEventListener('click', () => limpiarFormularioTamano());

    document.getElementById('category-tags')?.addEventListener('click', alClickEnEtiquetas);

    const categorySearchInput = document.getElementById('category-search-input');
    if (categorySearchInput) {
        categorySearchInput.oninput = (e) => {
            renderCategoryResults(e.target.value);
        };
    }

    document.addEventListener('click', (e) => {
        const results = document.getElementById('category-results');
        if (results && !e.target.closest('.category-search-container')) {
            results.classList.add('hidden');
        }
    });

    const fileInput = document.getElementById('file-input');
    const btnUpload = document.getElementById('btn-upload-img');
    if (btnUpload && fileInput) {
        btnUpload.onclick = () => fileInput.click();
        fileInput.onchange = (e) => {
            const file = e.target.files[0];
            if (file) {
                const reader = new FileReader();
                reader.onload = (ev) => {
                    const preview = document.getElementById('preview-img');
                    if (preview) preview.src = ev.target.result;
                };
                reader.readAsDataURL(file);
            }
        };
    }
};

const loadInventory = async () => {
    try {
        const [resP, resJ] = await Promise.all([authFetch('/productos'), authFetch('/juegos')]);
        let combined = [];

        if (resP.ok) {
            const data = await resP.json();
            combined = combined.concat(data.map((p) => ({ ...p, type: 'producto', category: p.zona })));
        }
        if (resJ.ok) {
            const data = await resJ.json();
            combined = combined.concat(data.map((j) => ({ ...j, type: 'juego', category: 'JUEGO' })));
        }

        allInventory = combined;
        renderInventory();
    } catch (e) {
        console.error(e);
    }
};

const loadTamanos = async () => {
    try {
        const res = await authFetch('/tamanos-juego');
        if (res.ok) allTamanos = await res.json();
    } catch (e) {
        console.error(e);
    }
};

// Géneros de juegos y categorías del menú comparten tabla y se separan por tipo (#216): se piden por
// separado con ?tipo= para que el selector nunca ofrezca una categoría que la API rechazaría con 400.
const loadCategories = async () => {
    try {
        const respuestas = await Promise.all(
            [true, false].map((esJuego) => authFetch(`/categorias?tipo=${tipoDeCategoria(esJuego)}`))
        );
        const listas = await Promise.all(respuestas.map((res) => (res.ok ? res.json() : [])));
        allCategories = listas.flat();
    } catch (e) {
        console.error(e);
    }
};

const esJuegoElFormulario = () => document.getElementById('prod-zona')?.value === 'JUEGO';

const renderInventory = () => {
    const container = document.getElementById('admin-products-container');
    const template = document.getElementById('template-admin-card');
    if (!container || !template) return;

    container.innerHTML = '';

    const filtered = allInventory.filter((item) => {
        const matchCat = currentCategory === 'all' || item.category === currentCategory;
        const matchStatus = currentStatus === 'all' || (currentStatus === 'active' ? item.activado : !item.activado);
        const matchSearch = item.nombre.toLowerCase().includes(searchStr);
        return matchCat && matchStatus && matchSearch;
    });

    filtered.forEach((item) => {
        const clon = template.content.cloneNode(true);
        const card = clon.querySelector('.contenedor-producto');
        const img = clon.querySelector('.prod-img');

        card.classList.add(item.activado ? 'activo' : 'inactivo');
        clon.querySelector('.prod-name').textContent = item.nombre;
        clon.querySelector('.val-price').textContent = textoPrecioCatalogo(item);
        // Etiqueta de color del tamaño, como la del juego en el local (#37)
        pintarEtiquetaTamano(clon.querySelector('.etiqueta-tamano'), item.type === 'juego' ? item.tamano : null);

        const categoriaVisual = item.type === 'juego' ? 'Juego de Mesa' : item.zona;
        clon.querySelector('.prod-cat').textContent = categoriaVisual;

        const imgDefault =
            {
                COCINA: '../assets/productos/default-burger.png',
                CAFETERIA: '../assets/productos/default-drink.png',
                JUEGO: '../assets/productos/default-game.png'
            }[item.category] || '../assets/productos/default-burger.png';

        // Misma función que el POS (#96)
        img.src = rutaImagen(item.imagen, imgDefault);

        img.onerror = () => {
            img.src = imgDefault;
        };

        const boton = clon.querySelector('.btn-disponibilidad');
        if (item.type === 'producto') {
            const agotado = item.estado === false;
            boton.hidden = false;
            boton.classList.toggle('agotado', agotado);
            boton.textContent = agotado ? 'Agotado · Reponer' : 'Marcar agotado';
            boton.onclick = async (evento) => {
                evento.stopPropagation();
                boton.disabled = true;
                try {
                    const res = await authFetch(`/productos/${item.id}/disponibilidad`, {
                        method: 'PUT',
                        body: JSON.stringify({ disponible: agotado })
                    });
                    if (!res.ok) throw new Error();
                    await loadInventory();
                } catch {
                    mostrarNotificacion('Error', 'No se pudo cambiar la disponibilidad del producto.');
                } finally {
                    boton.disabled = false;
                }
            };
        } else {
            boton.remove();
        }

        const btnToggle = clon.querySelector('.btn-toggle-status');
        if (btnToggle) {
            btnToggle.textContent = item.activado ? 'Anular' : 'Activar';

            btnToggle.onclick = (e) => {
                e.stopPropagation();
                toggleStatus(item);
            };
        }

        clon.querySelector('.btn-edit-float').onclick = (e) => {
            e.stopPropagation();
            openModal(item);
        };

        container.appendChild(clon);
    });
};

// El texto llega tal cual lo escribió la persona: se compara en minúsculas, pero "Crear" usa su ortografía
const renderCategoryResults = (texto) => {
    const term = texto.toLowerCase();
    const resultsDiv = document.getElementById('category-results');
    if (!resultsDiv) return;
    if (!term) {
        resultsDiv.classList.add('hidden');
        return;
    }

    const esJuego = esJuegoElFormulario();
    const delTipo = categoriasDelTipo(allCategories, esJuego);
    const filtered = delTipo.filter(
        (c) => c.nombre.toLowerCase().includes(term) && !selectedCategories.find((sel) => sel.id === c.id)
    );
    // Si lo escrito no existe todavía, se ofrece crearla con el tipo del formulario (#220)
    // Una misma palabra puede ser género de juegos y categoría de productos: solo cuenta el tipo del formulario (#274)
    const nombreNuevo = texto.trim();
    const puedeCrear = puedeCrearCategoria(allCategories, esJuego, nombreNuevo);

    const opcionesHTML = filtered
        .map((c) => {
            const editarHTML = botonEditarHTML(c);
            return `<div class="category-option" role="button" tabindex="0" data-id="${Number(c.id)}" data-nombre="${escaparHTML(c.nombre)}" data-tipo="${escaparHTML(c.tipo)}">${escaparHTML(c.nombre)} ${editarHTML}</div>`;
        })
        .join('');
    const crearHTML = puedeCrear
        ? `<div class="category-option" role="button" tabindex="0" data-crear="${escaparHTML(nombreNuevo)}"><i class="fa-solid fa-plus"></i> Crear categoría "${escaparHTML(nombreNuevo)}"</div>`
        : '';
    resultsDiv.innerHTML = opcionesHTML + crearHTML || '<div class="category-option">No hay resultados</div>';

    resultsDiv.querySelectorAll('.category-option').forEach((opt) => {
        if (opt.dataset.crear !== undefined) opt.onclick = () => crearCategoria(opt.dataset.crear);
        else if (opt.dataset.id)
            opt.onclick = (evento) => {
                if (evento.target.closest('[data-editar-categoria]')) return editarCategoria(Number(opt.dataset.id));
                addCategoryTag(opt.dataset.id, opt.dataset.nombre, opt.dataset.tipo);
            };
    });
    resultsDiv.classList.remove('hidden');
};

// Crea la categoría con el tipo del formulario: JUEGO desde un juego, PRODUCTO desde un producto (#220)
const crearCategoria = async (nombre) => {
    const esJuego = esJuegoElFormulario();
    const tipo = tipoDeCategoria(esJuego);
    const errorEl = document.getElementById('form-error-msg');
    try {
        const res = await authFetch('/categorias', { method: 'POST', body: JSON.stringify({ nombre, tipo }) });
        if (!res) return;
        if (res.ok) {
            const creada = await res.json();
            allCategories.push(creada);
            addCategoryTag(creada.id, creada.nombre, creada.tipo ?? tipo);
        } else if (errorEl) {
            const err = await res.json().catch(() => ({}));
            errorEl.textContent = `Error: ${err.message || 'No se pudo crear la categoría'}`;
            errorEl.className = 'error-text-visible';
        }
    } catch {
        if (errorEl) {
            errorEl.textContent = 'Error de conexión con el servidor.';
            errorEl.className = 'error-text-visible';
        }
    }
};

function botonEditarHTML(categoria) {
    return `<button type="button" data-editar-categoria="${Number(categoria.id)}" aria-label="Editar nombre de ${escaparHTML(categoria.nombre)}" title="Editar nombre de categoría"><i class="fa-solid fa-pen"></i></button>`;
}

async function editarCategoria(id) {
    const categoria = allCategories.find((c) => c.id === id);
    if (!categoria) return;
    const nombre = window.prompt('Nuevo nombre de la categoría en todo el catálogo:', categoria.nombre)?.trim();
    if (nombre === undefined || nombre === categoria.nombre) return;
    const errorEl = document.getElementById('form-error-msg');
    errorEl.className = 'error-text-hidden';
    try {
        if (!nombre) throw new Error('El nombre es obligatorio.');
        const res = await authFetch(`/categorias/${id}`, { method: 'PUT', body: JSON.stringify({ nombre }) });
        if (!res) return;
        const datos = await res.json();
        if (!res.ok) throw new Error(datos.message || 'No se pudo editar la categoría.');
        categoria.nombre = datos.nombre;
        // Los ítems de la pantalla traen su propia copia de las categorías: se vuelve a pedir el inventario
        // para que no muestren el nombre viejo hasta recargar.
        await loadInventory();
        selectedCategories = selectedCategories.map((c) => (c.id === id ? categoria : c));
        renderTags();
        document.getElementById('category-search-input').value = '';
        document.getElementById('category-results').classList.add('hidden');
        mostrarNotificacion('Categorías', 'Categoría actualizada.', false);
    } catch (error) {
        errorEl.textContent = error.message;
        errorEl.className = 'error-text-visible';
    }
}

const addCategoryTag = (id, nombre, tipo) => {
    selectedCategories.push({ id: parseInt(id), nombre, tipo });
    const input = document.getElementById('category-search-input');
    if (input) input.value = '';
    document.getElementById('category-results')?.classList.add('hidden');
    renderTags();
};

const removeCategoryTag = (id) => {
    selectedCategories = selectedCategories.filter((c) => c.id !== id);
    renderTags();
};

const renderTags = () => {
    const container = document.getElementById('category-tags');
    if (container) {
        container.innerHTML = selectedCategories
            .map((c) => {
                const editarHTML = botonEditarHTML(c);
                return `
            <span class="tag">${escaparHTML(c.nombre)}${editarHTML}<i class='fa-solid fa-xmark' data-quitar-categoria="${Number(c.id)}"></i></span>
        `;
            })
            .join('');
    }
};

// Un solo oyente para el lápiz y la "x" de las etiquetas: la CSP no deja manejadores onclick="…" en el HTML (#179).
// Se pone al cargar la pantalla (no al importar el módulo), cuando el HTML de las etiquetas ya existe (#276).
const alClickEnEtiquetas = (evento) => {
    const editar = evento.target.closest('[data-editar-categoria]');
    if (editar) return editarCategoria(Number(editar.dataset.editarCategoria));
    const quitar = evento.target.closest('[data-quitar-categoria]');
    if (quitar) removeCategoryTag(Number(quitar.dataset.quitarCategoria));
};

const openModal = (item = null) => {
    EDIT_ID = item ? item.id : null;
    selectedCategories = (item?.Categoria ?? item?.Categorias ?? []).map(
        (c) => allCategories.find((categoria) => categoria.id === c.id) ?? c
    );

    const setVal = (id, val) => {
        const el = document.getElementById(id);
        if (el) el.value = val;
    };

    const errorEl = document.getElementById('form-error-msg');
    if (errorEl) {
        errorEl.textContent = '';
        errorEl.className = 'error-text-hidden';
    }

    const formTitle = document.getElementById('form-title');
    if (formTitle) formTitle.textContent = item ? 'Editar producto' : 'Nuevo producto';

    setVal('prod-nombre', item ? item.nombre : '');
    setVal('prod-descripcion', item?.descripcion ?? '');
    setVal('prod-precio', item ? item.precio : '');
    setVal('prod-activado', item ? item.activado.toString() : 'true');

    const previewImg = document.getElementById('preview-img');
    if (previewImg) {
        previewImg.src = rutaImagen(item?.imagen, '../assets/productos/default-burger.png');
    }

    const selectZona = document.getElementById('prod-zona');
    if (selectZona) {
        const options = selectZona.options;
        for (const opt of options) opt.disabled = false;
        selectZona.disabled = false;

        if (item) {
            if (item.type === 'juego') {
                selectZona.value = 'JUEGO';
                selectZona.disabled = true;
            } else {
                for (const opt of options) if (opt.value === 'JUEGO') opt.disabled = true;
                selectZona.value = item.zona;
            }
        } else {
            selectZona.value = 'COCINA';
        }
        selectZona.dispatchEvent(new Event('change'));
    }

    renderSelectorTamano(item?.type === 'juego' ? item.tamano_id : null);

    setVal('prod-jug-min', item?.jugadores_min || 1);
    setVal('prod-jug-max', item?.jugadores_max || 4);
    setVal('prod-tiempo', item?.tiempo_partida || 30);
    renderSelectorDificultad(item?.type === 'juego' ? item.dificultad : null);
    setVal('prod-enlace', item?.type === 'juego' ? (item.enlace ?? '') : '');
    setVal('prod-edad-minima', item?.type === 'juego' ? (item.edad_minima ?? '') : '');
    setVal('prod-tiempo-min', item?.type === 'juego' ? (item.tiempo_partida_min ?? '') : '');

    renderTags();

    const overlay = document.getElementById('modal-overlay');
    const modal = document.getElementById('product-modal');
    if (overlay) overlay.className = 'modal-overlay-visible';
    if (modal) modal.className = 'custom-modal-visible';
};

const handleSave = async () => {
    const errorEl = document.getElementById('form-error-msg');
    const previewImg = document.getElementById('preview-img');
    const zona = document.getElementById('prod-zona')?.value;
    const nombre = document.getElementById('prod-nombre')?.value;
    const precio = parseFloat(document.getElementById('prod-precio')?.value);
    const tamanoId = parseInt(document.getElementById('prod-tamano')?.value);
    const esJuego = zona === 'JUEGO';

    // El precio de un juego sale de su tamaño (#37): se pide el tamaño, no el precio
    const falta = esJuego ? !nombre || isNaN(tamanoId) : !nombre || isNaN(precio);
    if (falta) {
        if (errorEl) {
            errorEl.textContent = esJuego ? 'Nombre y tamaño son obligatorios.' : 'Nombre y precio son obligatorios.';
            errorEl.className = 'error-text-visible';
        }
        return;
    }

    const descripcionTexto = document.getElementById('prod-descripcion')?.value ?? '';
    const errorDescripcion = errorDeDescripcion(descripcionTexto);
    if (errorDescripcion) {
        if (errorEl) {
            errorEl.textContent = errorDescripcion;
            errorEl.className = 'error-text-visible';
        }
        return;
    }

    const data = {
        nombre,
        activado: document.getElementById('prod-activado')?.value === 'true',
        categorias: selectedCategories.map((c) => c.id),
        imagen: previewImg.src.includes('data:image')
            ? previewImg.src
            : (EDIT_ID && allInventory.find((i) => i.id === EDIT_ID)?.imagen) || null
    };

    if (esJuego) {
        data.tamano_id = tamanoId;
        data.jugadores_min = parseInt(document.getElementById('prod-jug-min')?.value);
        data.jugadores_max = parseInt(document.getElementById('prod-jug-max')?.value);
        // Obligatorio en la base: sin él, crear un juego desde aquí daba 500 (#28)
        data.tiempo_partida = parseInt(document.getElementById('prod-tiempo')?.value);
        // Campos de la landing (#220): opcionales; si el tiempo mínimo pasa al de partida, la API responde 400
        Object.assign(
            data,
            camposNuevosDeJuego({
                enlace: document.getElementById('prod-enlace').value,
                descripcion: descripcionTexto,
                dificultad: document.getElementById('prod-dificultad')?.value,
                edadMinima: document.getElementById('prod-edad-minima')?.value,
                tiempoMinimo: document.getElementById('prod-tiempo-min')?.value
            })
        );
    } else {
        Object.assign(data, camposNuevosDeProducto({ descripcion: descripcionTexto }));
        data.precio = precio;
        data.zona = zona;
    }

    const endpoint = zona === 'JUEGO' ? '/juegos' : '/productos';
    const url = EDIT_ID ? `${endpoint}/${EDIT_ID}` : endpoint;

    try {
        const res = await authFetch(url, {
            method: EDIT_ID ? 'PUT' : 'POST',
            body: JSON.stringify(data)
        });

        if (res.ok) {
            closeAllModals();
            await loadInventory();
        } else {
            const err = await res.json();
            if (errorEl) {
                errorEl.textContent = `Error: ${err.message || 'No se pudo guardar'}`;
                errorEl.className = 'error-text-visible';
            }
        }
    } catch (e) {
        if (errorEl) {
            errorEl.textContent = 'Error de conexión con el servidor.';
            errorEl.className = 'error-text-visible';
        }
    }
};

const closeAllModals = () => {
    document.getElementById('modal-overlay').className = 'modal-overlay-hidden';
    document.getElementById('product-modal').className = 'custom-modal-hidden';
    document.getElementById('status-modal').className = 'custom-modal-hidden';
    const tamanosModal = document.getElementById('tamanos-modal');
    if (tamanosModal) tamanosModal.className = 'custom-modal-hidden';
    EDIT_ID = null;
    ITEM_PARA_TOGGLE = null;
    selectedCategories = [];

    const fileInput = document.getElementById('file-input');
    if (fileInput) fileInput.value = '';
};

const toggleStatus = (item) => {
    ITEM_PARA_TOGGLE = item;
    const nextStatus = !item.activado;
    const msg = document.getElementById('status-modal-message');
    const btnConfirm = document.getElementById('btn-status-confirm');

    if (msg)
        msg.innerHTML = `¿Deseas <strong>${escaparHTML(nextStatus ? 'activar' : 'desactivar')}</strong> <br> "<strong>${escaparHTML(item.nombre)}</strong>"?`;

    if (btnConfirm) {
        btnConfirm.className = 'btn-primary ' + (nextStatus ? 'confirm-activar' : 'confirm-desactivar');
        btnConfirm.textContent = nextStatus ? 'Activar Producto' : 'Desactivar Producto';
    }

    document.getElementById('status-modal').className = 'custom-modal-visible';
    document.getElementById('modal-overlay').className = 'modal-overlay-visible';
};

const handleConfirmToggle = async () => {
    if (!ITEM_PARA_TOGGLE) return;
    const endpoint =
        ITEM_PARA_TOGGLE.type === 'producto' ? `/productos/${ITEM_PARA_TOGGLE.id}` : `/juegos/${ITEM_PARA_TOGGLE.id}`;

    try {
        const res = await authFetch(endpoint, {
            method: 'PUT',
            body: JSON.stringify({ activado: !ITEM_PARA_TOGGLE.activado })
        });
        if (res.ok) {
            closeAllModals();
            await loadInventory();
        }
    } catch (e) {
        console.error(e);
    }
};

// ---------------------------------------------------------------------------------------------
// Tamaños de juego (#37, RF-57). D3: se administran aquí, en un panel del catálogo. El nombre va con
// textContent y el color con style.backgroundColor después de validarlo (tamanos.js): nunca en innerHTML.

// Selector del formulario de juego: los tamaños activos ("Mediano · Bs 15.00")
const renderSelectorTamano = (tamanoIdActual) => {
    const select = document.getElementById('prod-tamano');
    if (!select) return;
    select.replaceChildren();

    const vacia = document.createElement('option');
    vacia.value = '';
    vacia.textContent = allTamanos.some((t) => t.activo) ? 'Elegir tamaño…' : 'Primero cree un tamaño (botón Tamaños)';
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

// Selector de dificultad del formulario de juego: la vacía es "por confirmar" (#220)
const renderSelectorDificultad = (actual) => {
    const select = document.getElementById('prod-dificultad');
    if (!select) return;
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
    const errorEl = document.getElementById('tamano-error-msg');
    if (!errorEl) return;
    errorEl.textContent = mensaje || '';
    errorEl.className = mensaje ? 'error-text-visible' : 'error-text-hidden';
};

const limpiarFormularioTamano = (tamano = null) => {
    TAMANO_EDIT_ID = tamano ? tamano.id : null;
    const titulo = document.getElementById('tamano-form-titulo');
    if (titulo) titulo.textContent = tamano ? `Editar tamaño "${tamano.nombre}"` : 'Nuevo tamaño';
    document.getElementById('tamano-nombre').value = tamano ? tamano.nombre : '';
    document.getElementById('tamano-precio').value = tamano ? Number(tamano.precio) : '';
    // <input type="color"> trabaja en minúsculas; un color inválido vuelve al gris por defecto
    document.getElementById('tamano-color').value = (colorSeguro(tamano?.color) || '#9E9E9E').toLowerCase();
    mostrarErrorTamano('');
};

const renderListaTamanos = () => {
    const lista = document.getElementById('tamanos-lista');
    const template = document.getElementById('template-tamano-fila');
    if (!lista || !template) return;
    lista.replaceChildren();

    if (allTamanos.length === 0) {
        const vacio = document.createElement('p');
        vacio.textContent = 'Todavía no hay tamaños.';
        lista.appendChild(vacio);
        return;
    }

    allTamanos.forEach((t) => {
        const clon = template.content.cloneNode(true);
        const fila = clon.querySelector('.tamano-fila');
        if (!t.activo) fila.classList.add('inactivo');
        pintarEtiquetaTamano(clon.querySelector('.etiqueta-tamano'), t);
        clon.querySelector('.tamano-precio').textContent = textoPrecio(t.precio);
        clon.querySelector('.tamano-estado').textContent = t.activo ? 'Activo' : 'Desactivado';
        clon.querySelector('.btn-tamano-editar').onclick = () => limpiarFormularioTamano(t);
        const btnActivo = clon.querySelector('.btn-tamano-activo');
        btnActivo.textContent = t.activo ? 'Desactivar' : 'Activar';
        btnActivo.onclick = () => cambiarActivoTamano(t);
        lista.appendChild(clon);
    });
};

const abrirPanelTamanos = async () => {
    await loadTamanos();
    renderListaTamanos();
    limpiarFormularioTamano();
    document.getElementById('modal-overlay').className = 'modal-overlay-visible';
    document.getElementById('tamanos-modal').className = 'custom-modal-visible';
};

// Después de un cambio: la lista del panel y las etiquetas y precios de las tarjetas
const recargarTamanos = async () => {
    await loadTamanos();
    renderListaTamanos();
    await loadInventory();
};

const enviarTamano = async (url, metodo, datos) => {
    try {
        const res = await authFetch(url, { method: metodo, body: JSON.stringify(datos) });
        if (!res) return false;
        if (res.ok) return true;
        // 409: nombre repetido o tamaño con juegos (D1); 400: dato inválido. El mensaje lo da la API.
        const err = await res.json().catch(() => ({}));
        mostrarErrorTamano(err.message || 'No se pudo guardar el tamaño.');
        return false;
    } catch {
        mostrarErrorTamano('Error de conexión con el servidor.');
        return false;
    }
};

const guardarTamano = async () => {
    const nombre = document.getElementById('tamano-nombre').value.trim();
    const precioTexto = document.getElementById('tamano-precio').value;
    const color = document.getElementById('tamano-color').value;

    if (!nombre || precioTexto === '') {
        mostrarErrorTamano('Nombre y precio son obligatorios.');
        return;
    }

    const datos = { nombre, precio: Number(precioTexto), color: color.toUpperCase() };
    const ok = TAMANO_EDIT_ID
        ? await enviarTamano(`/tamanos-juego/${TAMANO_EDIT_ID}`, 'PUT', datos)
        : await enviarTamano('/tamanos-juego', 'POST', datos);
    if (ok) {
        limpiarFormularioTamano();
        await recargarTamanos();
    }
};

const cambiarActivoTamano = async (tamano) => {
    mostrarErrorTamano('');
    const ok = await enviarTamano(`/tamanos-juego/${tamano.id}`, 'PUT', { activo: !tamano.activo });
    if (ok) await recargarTamanos();
};
