// Qué tarjetas muestra el menú de la caja al tomar un pedido (#432, RF-08, RF-10). Sin DOM, para probarlo con
// node --test (frontend/tests/menuDeLaCaja.test.js).
import { MODO_ENTRADA } from './entrada.js';
import { normalizar } from './mesasDelSalon.js';
import { textoPrecioCarta } from './tamanos.js';
import { productoDisponible, rutaImagen } from './utils.js';

// La pestaña de cada área: los productos se reparten por su zona (#32)
const PESTANA_POR_ZONA = { COCINA: 'comida', CAFETERIA: 'bebida' };
export const AREAS = { comida: 'Comida', bebida: 'Bebidas', juego: 'Juego' };
// El dibujo de cada pestaña, para lo que no tiene foto o cuya foto no carga (#517)
const DIBUJOS = {
    comida: '../assets/productos/default-burger.png',
    bebida: '../assets/productos/default-drink.png',
    juego: '../assets/productos/default-game.png'
};

/**
 * Sin texto, lo de la pestaña abierta. Con texto, lo que coincide en todo el menú, sin distinguir mayúsculas
 * ni tildes. Un producto agotado o desactivado no sale (productoDisponible), y en una orden con entrada por
 * persona tampoco los juegos sueltos (RN-24).
 * @param {{ productos: object[], juegos: object[] }} catalogo de GET /productos y GET /juegos
 * @param {{ texto?: string, pestana: 'comida'|'bebida'|'juego', modo?: { modo_juegos?: string } }} opciones
 * @returns {{ item: object, pestana: string }[]} primero los productos y después los juegos
 */
export function resultadosDelMenu({ productos, juegos }, { texto = '', pestana, modo }) {
    const buscado = normalizar(texto);
    const deProductos = productos
        .filter(productoDisponible)
        .map((item) => ({ item, pestana: PESTANA_POR_ZONA[String(item.zona).toUpperCase()] }))
        .filter((r) => r.pestana);
    const deJuegos =
        modo?.modo_juegos === MODO_ENTRADA
            ? []
            : juegos.filter((j) => j.activado === true).map((item) => ({ item, pestana: 'juego' }));
    const todos = [...deProductos, ...deJuegos];
    return buscado
        ? todos.filter((r) => normalizar(r.item.nombre).includes(buscado))
        : todos.filter((r) => r.pestana === pestana);
}

/**
 * El catálogo de la caja sin internet: lo de la pestaña abierta (la zona del producto, o JUEGOS) que coincide
 * con lo escrito. La foto trae otra forma que GET /productos, por eso no usa resultadosDelMenu.
 */
export function catalogoSinInternet({ productos, juegos }, pestania, texto) {
    const buscado = normalizar(texto);
    const deLaPestania =
        pestania === 'JUEGOS'
            ? juegos
            : productos.filter((p) => p.zona?.toUpperCase() === pestania && p.estado !== false);
    return deLaPestania.filter((item) => normalizar(item.nombre).includes(buscado));
}

export const hayBusqueda = (texto) => normalizar(texto) !== '';

/** "5 resultados para «ca» en todo el menú", también cuando no hay ninguno */
export function textoHallados(cantidad, texto) {
    const buscado = `«${texto.trim()}» en todo el menú`;
    if (cantidad === 0) return `No hay resultados para ${buscado}`;
    return `${cantidad} ${cantidad === 1 ? 'resultado' : 'resultados'} para ${buscado}`;
}

function textoJugadores({ jugadores_min: min, jugadores_max: max }) {
    if (!max) return '';
    return min && min < max ? `${min} a ${max} jugadores` : `${max} ${max === 1 ? 'jugador' : 'jugadores'}`;
}

/**
 * Los textos de una tarjeta. `detalle`: los jugadores de un juego; al buscar, además el área de cada cosa.
 * `hablado`: lo que lee un lector de pantalla. `foto`: la del producto o juego; `dibujo`: el que la reemplaza.
 */
export function datosDeProducto({ item, pestana }, buscando) {
    const esJuego = pestana === 'juego';
    const area = AREAS[pestana];
    // En un juego, `precio` es el de su tamaño (RN-08): lo que se cobra al prestarlo ahora
    const precio = textoPrecioCarta(item, esJuego);
    const detalle = [buscando ? area : '', esJuego ? textoJugadores(item) : ''].filter(Boolean).join(' · ');
    const dibujo = DIBUJOS[pestana];
    return {
        nombre: item.nombre,
        detalle,
        precio,
        hablado: `Agregar ${item.nombre}, ${precio}, ${area}`,
        // Misma función que el admin (#96)
        foto: rutaImagen(item.imagen, dibujo),
        dibujo
    };
}
