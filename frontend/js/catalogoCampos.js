// Campos del catálogo que agregó #216 para la landing (ADR-013, RF-37 y RF-68): lógica del formulario del
// panel sin DOM, para poder probarla con node --test.
import { normalizar } from './mesasDelSalon.js';

// Dificultad de un juego. Los valores son los de la base (backend/src/config/catalogo.js); la etiqueta es lo
// que ve el administrador. Una dificultad vacía significa "por confirmar".
export const DIFICULTADES = Object.freeze([
    { valor: 'FACIL', etiqueta: 'Fácil' },
    { valor: 'MEDIO', etiqueta: 'Medio' },
    { valor: 'MEDIO_DIFICIL', etiqueta: 'Medio-difícil' },
    { valor: 'DIFICIL', etiqueta: 'Difícil' }
]);

// Mismo límite que LARGO_DESCRIPCION del backend: se avisa antes de enviar, pero la API sigue siendo la que valida.
export const LARGO_DESCRIPCION = 1000;

// Un juego usa categorías de tipo JUEGO y un producto, de tipo PRODUCTO (la API responde 400 si se mezclan).
export const tipoDeCategoria = (esJuego) => (esJuego ? 'JUEGO' : 'PRODUCTO');

// Solo las categorías del tipo que corresponde al formulario. Una sin tipo (respuesta vieja) no se ofrece.
export const categoriasDelTipo = (categorias, esJuego) => {
    const tipo = tipoDeCategoria(esJuego);
    return categorias.filter((c) => c.tipo === tipo);
};

// ¿Se ofrece "Crear categoría" para lo escrito? Sí si hay texto y ninguna categoría del MISMO tipo tiene ese
// nombre (sin distinguir mayúsculas ni espacios de los bordes, como el índice único del backend, #274).
// Un nombre que solo existe en el otro tipo sí se puede crear.
export const puedeCrearCategoria = (categorias, esJuego, texto) => {
    const nombre = String(texto ?? '')
        .trim()
        .toLowerCase();
    if (!nombre) return false;
    return !categoriasDelTipo(categorias, esJuego).some((c) => c.nombre.trim().toLowerCase() === nombre);
};

// Las categorías de ese tipo que se ofrecen al escribir, sin las ya elegidas. Buscar ignora las tildes; crear, no
// (puedeCrearCategoria): el backend sí distingue "Café" de "Cafe".
export const categoriasQueCoinciden = (categorias, esJuego, texto, elegidas = []) => {
    const buscado = normalizar(texto);
    return categoriasDelTipo(categorias, esJuego).filter(
        (c) => normalizar(c.nombre).includes(buscado) && !elegidas.some((elegida) => elegida.id === c.id)
    );
};

// Al pasar de producto a juego (o al revés) las etiquetas ya elegidas dejan de valer: se quitan las de otro tipo.
export const etiquetasDelTipo = (seleccionadas, esJuego) => {
    const tipo = tipoDeCategoria(esJuego);
    return seleccionadas.filter((c) => c.tipo === tipo);
};

// Entero opcional de un <input>: vacío → null (la API lo guarda como "sin dato"); un texto que no es un
// número entero → NaN, para que la API conteste 400 con su mensaje en vez de adivinar.
export const enteroOpcional = (texto) => {
    const limpio = String(texto ?? '').trim();
    if (limpio === '') return null;
    return /^-?\d+$/.test(limpio) ? Number(limpio) : NaN;
};

// Texto opcional: vacío o solo espacios → null.
export const textoOpcional = (texto) => {
    const limpio = String(texto ?? '').trim();
    return limpio === '' ? null : limpio;
};

// Al editar sin foto nueva, la API conserva la imagen si se omite el campo (#462).
export const campoImagen = (imagen, editando) => {
    if (imagen?.startsWith('/fotos/')) return { imagen };
    return editando ? {} : { imagen: null };
};

// Campos nuevos de un juego, listos para el cuerpo del POST/PUT.
export const camposNuevosDeJuego = ({ descripcion, dificultad, edadMinima, tiempoMinimo, enlace }) => ({
    enlace: textoOpcional(enlace),
    descripcion: textoOpcional(descripcion),
    dificultad: dificultad ? dificultad : null,
    edad_minima: enteroOpcional(edadMinima),
    tiempo_partida_min: enteroOpcional(tiempoMinimo)
});

// Un producto solo tiene descripción.
export const camposNuevosDeProducto = ({ descripcion }) => ({ descripcion: textoOpcional(descripcion) });

// Aviso antes de enviar; devuelve el mensaje o null si está bien.
export const errorDeDescripcion = (descripcion) =>
    textoOpcional(descripcion) !== null && descripcion.trim().length > LARGO_DESCRIPCION
        ? `La descripción puede tener hasta ${LARGO_DESCRIPCION} caracteres.`
        : null;

// Lo que se ve en la lista del panel (#448). `category` es la zona del producto, o JUEGO.
export const filtrarCatalogo = (items, { tipo = 'all', estado = 'active', busqueda = '' } = {}) => {
    const buscado = normalizar(busqueda);
    return items.filter(
        (item) =>
            (tipo === 'all' || item.category === tipo) &&
            (estado === 'all' || (estado === 'active') === Boolean(item.activado)) &&
            normalizar(item.nombre).includes(buscado)
    );
};

const AREAS = { COCINA: 'Cocina', CAFETERIA: 'Cafetería', JUEGO: 'Juego' };
export const nombreArea = (categoria) => AREAS[categoria] ?? categoria;

const vacio = (texto) => String(texto ?? '').trim() === '';

// Nombra solo lo que falta (#448): "Falta el precio.", "Elige un tamaño."; '' si no falta nada.
export const textoDeLoQueFalta = (esJuego, { nombre, precio, tamano, duracion }) => {
    const faltan = [];
    if (vacio(nombre)) faltan.push('el nombre');
    if (!esJuego && vacio(precio)) faltan.push('el precio');
    if (esJuego && vacio(duracion)) faltan.push('la duración');

    const frases = [];
    if (faltan.length === 1) frases.push(`Falta ${faltan[0]}.`);
    if (faltan.length > 1) frases.push(`Faltan ${faltan.join(' y ')}.`);
    if (esJuego && vacio(tamano)) frases.push('Elige un tamaño.');
    return frases.join(' ');
};

// Cuerpo del POST o PUT a partir de lo escrito. `activado` es lo elegido en «Estado», que al editar llega con el
// valor guardado (#520). Sin foto nueva se conserva la anterior (#462).
export const cuerpoDelFormulario = (datos, editando) => {
    const esJuego = datos.queEs === 'JUEGO';
    const comun = {
        nombre: datos.nombre.trim(),
        categorias: datos.categorias,
        activado: datos.activado,
        ...campoImagen(datos.imagen, editando)
    };

    if (!esJuego) {
        return {
            ...comun,
            ...camposNuevosDeProducto({ descripcion: datos.descripcion }),
            precio: Number(datos.precio),
            zona: datos.queEs
        };
    }
    return {
        ...comun,
        ...camposNuevosDeJuego(datos),
        tamano_id: Number(datos.tamano),
        jugadores_min: enteroOpcional(datos.jugadoresMin),
        jugadores_max: enteroOpcional(datos.jugadoresMax),
        // Obligatorio en la base: sin él, crear un juego desde aquí daba 500 (#28)
        tiempo_partida: enteroOpcional(datos.duracion)
    };
};
