// Lo que Importar Excel (#449) escribe, sin DOM para poder probarlo.

// Qué hacer después de un "No se importó nada". `estado` es el código HTTP de la respuesta
export function textoDeImportacionFallida(estado, mensaje = '') {
    const texto = mensaje.trim();
    const conPunto = /[.!?]$/.test(texto) || !texto ? texto : `${texto}.`;
    // Solo un error de la planilla se arregla corrigiéndola
    const corregir = estado < 500 && /\bfila\b/i.test(texto);
    const queHacer = corregir ? 'Corrige esa fila y elige el archivo otra vez.' : 'Elige el archivo otra vez.';
    return `${conPunto} ${queHacer}`.trim();
}

export function textoDeJuegosImportados({ importados, omitidos }) {
    const resumen = `Juegos nuevos: ${importados}.`;
    if (!omitidos.length) return resumen;

    const visibles = omitidos.slice(0, 5).map(({ nombre, fila }) => {
        const letras = Array.from(nombre.trim().replace(/\s+/g, ' '));
        const breve = letras.length > 24 ? letras.slice(0, 23).join('') + '…' : letras.join('');
        return `${breve} (fila ${fila})`;
    });
    const restantes = omitidos.length - visibles.length;
    const lista = visibles.join(', ') + (restantes ? ` y ${restantes} más.` : '.');
    return `${resumen} Ya estaban y no se tocaron (${omitidos.length}): ${lista}`;
}
