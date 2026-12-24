// El inicio de sesión y la pantalla del día son páginas aparte, sin el botón de modo oscuro: siguen el modo del
// equipo (#400). Recordar el modo elegido en la caja es #404.
document.body.classList.toggle('dark-mode', window.matchMedia('(prefers-color-scheme: dark)').matches);
