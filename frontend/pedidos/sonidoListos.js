// RF-65. Solo un gesto puede crear el contexto, incluso al volver de otra aplicación.
export function crearSonidoListos(Contexto = globalThis.AudioContext ?? globalThis.webkitAudioContext) {
    let contexto;

    async function reanudar() {
        if (contexto?.state !== 'suspended' && contexto?.state !== 'interrupted') return;
        try {
            await contexto.resume();
        } catch {
            // El navegador puede exigir otro gesto.
        }
    }

    function habilitar() {
        if (!Contexto) return;
        try {
            contexto ??= new Contexto();
        } catch {
            return;
        }
        return reanudar();
    }

    function sonar() {
        // No encolar tonos que sonarían tarde al desbloquear el audio.
        if (contexto?.state !== 'running') return;
        try {
            const tono = contexto.createOscillator();
            const volumen = contexto.createGain();
            const inicio = contexto.currentTime;
            const fin = inicio + 0.3;
            tono.frequency.value = 880;
            volumen.gain.setValueAtTime(0, inicio);
            volumen.gain.linearRampToValueAtTime(0.2, inicio + 0.01);
            volumen.gain.linearRampToValueAtTime(0, fin);
            tono.connect(volumen);
            volumen.connect(contexto.destination);
            tono.start(inicio);
            tono.stop(fin);
        } catch {
            // El audio es opcional y no debe interrumpir la consulta.
        }
    }

    return { habilitar, reanudar, sonar };
}
