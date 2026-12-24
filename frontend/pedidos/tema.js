// La app del personal sigue siempre el modo claro u oscuro del celular (decisión de Marcelo, #405), también si cambia con
// la app abierta. Va en un <script> común al principio del <body>: como módulo correría después del primer dibujo y en
// oscuro se vería un destello claro.
(() => {
    const oscuro = window.matchMedia('(prefers-color-scheme: dark)');
    const aplicar = () => document.body.classList.toggle('dark-mode', oscuro.matches);
    oscuro.addEventListener('change', aplicar);
    aplicar();
})();
