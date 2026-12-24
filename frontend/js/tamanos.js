// Etiqueta de color del tamaño de un juego (#37, RF-57): la misma que tiene el juego en el local.
// Las funciones de cálculo no usan el DOM, para probarlas con node --test (frontend/tests/tamanos.test.js).
//
// Seguridad: el color llega de la API. Solo se usa si es exactamente #RRGGBB, y se pone con
// elemento.style.backgroundColor, nunca dentro de innerHTML ni de un atributo style armado como texto.
// El nombre va con textContent. Así un color o un nombre mal guardado no puede inyectar HTML ni CSS.

const COLOR_HEX = /^#[0-9A-Fa-f]{6}$/;

// El color si es #RRGGBB (en mayúsculas), o null
export const colorSeguro = (color) => (typeof color === 'string' && COLOR_HEX.test(color) ? color.toUpperCase() : null);

// Texto oscuro o claro según lo claro que sea el fondo, para que el nombre se lea en cualquier etiqueta
// (luminancia relativa de WCAG; el corte de 0.179 es donde los dos contrastes son iguales).
export const colorDeTexto = (color) => {
    const hex = colorSeguro(color);
    if (!hex) return '#212121';
    const canal = (i) => {
        const c = parseInt(hex.slice(i, i + 2), 16) / 255;
        return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    };
    const luminancia = 0.2126 * canal(1) + 0.7152 * canal(3) + 0.0722 * canal(5);
    return luminancia > 0.179 ? '#212121' : '#FFFFFF';
};

export const textoPrecio = (precio) => `Bs ${Number(precio ?? 0).toFixed(2)}`;

// Precio en la carta de la caja. Sin tamaño, un juego no tiene precio ni se puede prestar (#414).
export const textoPrecioCarta = (item, esJuego) =>
    esJuego && item.precio == null ? 'Sin tamaño' : `Bs ${item.precio}`;

// Precio en las tarjetas del catálogo del administrador: un juego sin tamaño no es gratis (#419).
export const textoPrecioCatalogo = (item) =>
    item.type === 'juego' && item.precio == null ? 'Sin tamaño' : textoPrecio(item.precio);

// "Mediano · Bs 15.00": opción del selector del formulario de juego
export const textoOpcionTamano = (tamano) => `${tamano.nombre} · ${textoPrecio(tamano.precio)}`;

// Pinta la etiqueta en un elemento que ya existe (un <span> de la plantilla). Sin tamaño, la oculta.
export const pintarEtiquetaTamano = (elemento, tamano) => {
    if (!elemento) return;
    if (!tamano) {
        elemento.style.display = 'none';
        return;
    }
    elemento.textContent = tamano.nombre;
    elemento.title = `Tamaño ${tamano.nombre}: ${textoPrecio(tamano.precio)}`;
    elemento.style.display = '';
    const color = colorSeguro(tamano.color);
    elemento.style.backgroundColor = color || '#9E9E9E';
    elemento.style.color = colorDeTexto(color || '#9E9E9E');
};
