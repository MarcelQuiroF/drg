// Lo común de las ventanas de la orden (#434), que son <dialog class="ventana">: el navegador ya atrapa el foco,
// cierra con Escape y devuelve el foco a lo que la abrió. Aquí se agregan los botones [data-cerrar] y, si se pide,
// cerrar tocando fuera.
export function prepararDialogo(dialogo, { cerrarFuera = true } = {}) {
    // Quien empieza a arrastrar dentro y suelta fuera (al seleccionar texto) no quiso cerrar
    let empezoFuera = false;
    dialogo.onpointerdown = (e) => {
        empezoFuera = e.target === dialogo;
    };
    dialogo.onclick = (e) => {
        const fuera = cerrarFuera && empezoFuera && e.target === dialogo;
        if (fuera || e.target.closest('[data-cerrar]')) dialogo.close();
    };
    return dialogo;
}
