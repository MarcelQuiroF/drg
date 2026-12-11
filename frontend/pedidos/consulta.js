// Las solicitudes de refresco se reúnen en un solo temporizador. Una consulta abortada conserva
// su turno hasta que termina, incluso al cambiar de zona o al regresar a la pestaña.
export function crearConsulta(consultar, espera) {
    let pendiente;
    let activa;
    let pausada = true;
    let retardoSolicitado;

    function programar(retardo = 0) {
        clearTimeout(pendiente);
        if (pausada || activa) return;
        pendiente = setTimeout(ejecutar, retardo);
    }

    async function ejecutar() {
        activa = new AbortController();
        try {
            await consultar(activa.signal);
        } finally {
            activa = null;
            const retardo = retardoSolicitado ?? espera();
            retardoSolicitado = undefined;
            programar(retardo);
        }
    }

    return {
        pausar() {
            pausada = true;
            retardoSolicitado = undefined;
            clearTimeout(pendiente);
            activa?.abort();
        },
        reanudar(retardo = 0) {
            pausada = false;
            if (activa) retardoSolicitado = retardo;
            programar(retardo);
        }
    };
}
