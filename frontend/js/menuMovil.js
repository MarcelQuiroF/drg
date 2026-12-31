// Menú lateral en celular y tablet (RNF-03, #73): se abre con un botón por encima de la página y se cierra al
// elegir una opción, al tocar afuera o con Escape. El tamaño de pantalla lo decide el CSS (barra-lateral.css):
// en una pantalla ancha el botón no se ve y la clase "abierto" no cambia nada.

export function iniciarMenuMovil(sidebar) {
    const boton = document.getElementById('abrir-menu');
    const fondo = document.getElementById('menu-fondo');
    if (!sidebar || !boton || !fondo) return;

    const mostrar = (abierto) => {
        sidebar.classList.toggle('abierto', abierto);
        boton.setAttribute('aria-expanded', String(abierto));
        fondo.hidden = !abierto;
    };

    boton.addEventListener('click', () => mostrar(true));
    fondo.addEventListener('click', () => mostrar(false));
    sidebar.addEventListener('click', (e) => {
        // «Modo oscuro» deja el menú abierto: no lleva a ninguna pantalla
        if (e.target.closest('.menu-link:not(.menu-tema)')) mostrar(false);
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') mostrar(false);
    });
}

// Con el menú encogido, el nombre sale en un globo al costado. El globo es fijo para que la lista con desplazamiento
// no lo corte (#430), así que no se mueve solo con ella: se le da la altura de su opción al pasar el mouse.
export function colocarGlobo(opcion) {
    const { top, height } = opcion.getBoundingClientRect();
    opcion.querySelector('span').style.top = `${top + height / 2}px`;
}
