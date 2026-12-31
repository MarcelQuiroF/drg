// Lo que Importar Excel (#449) escribe cuando algo falla, sin DOM para poder probarlo.

// Qué hacer después de un "No se importó nada". `estado` es el código HTTP de la respuesta
export function textoDeImportacionFallida(estado, mensaje = '') {
    const texto = mensaje.trim();
    const conPunto = /[.!?]$/.test(texto) || !texto ? texto : `${texto}.`;
    // Solo un error de la planilla se arregla corrigiéndola
    const corregir = estado < 500 && /\bfila\b/i.test(texto);
    const queHacer = corregir ? 'Corrige esa fila y elige el archivo otra vez.' : 'Elige el archivo otra vez.';
    return `${conPunto} ${queHacer}`.trim();
}
