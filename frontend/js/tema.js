// Modo claro u oscuro de la web de caja y administración (#404). El elegido con el botón se recuerda en este equipo; si
// nadie eligió, se sigue el del equipo. Va en un <script> común en el <head> (no como módulo, que corre después del
// primer dibujo) y pone la clase apenas aparece el <body>, para que no haya un destello del otro modo.
(() => {
    const CLAVE = 'tema_drg';
    const delEquipo = window.matchMedia('(prefers-color-scheme: dark)');
    const aplicar = () => {
        const elegido = localStorage.getItem(CLAVE);
        document.body.classList.toggle('dark-mode', elegido ? elegido === 'oscuro' : delEquipo.matches);
    };
    delEquipo.addEventListener('change', aplicar);
    // Se escucha desde el documento porque el botón todavía no existe cuando corre este script. El inicio de sesión y la
    // pantalla del día no lo tienen: solo aplican lo elegido.
    document.addEventListener('click', ({ target }) => {
        if (!target.closest('#dark-mode-btn')) return;
        localStorage.setItem(CLAVE, document.body.classList.toggle('dark-mode') ? 'oscuro' : 'claro');
    });
    new MutationObserver((_cambios, observador) => {
        if (!document.body) return;
        observador.disconnect();
        aplicar();
    }).observe(document.documentElement, { childList: true });
})();
