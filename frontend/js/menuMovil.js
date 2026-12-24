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
        if (e.target.closest('.menu-link')) mostrar(false);
    });
    document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape') mostrar(false);
    });
}
