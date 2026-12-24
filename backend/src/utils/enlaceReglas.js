// juego.enlace es STRING (varchar de 255 caracteres).
function enlacePublico(valor) {
    if (typeof valor !== 'string') return null;
    const enlace = valor.trim();
    if (!/^https?:\/\/[^/\s]/i.test(enlace) || /[\s\\]/.test(enlace) || !URL.canParse(enlace)) return null;
    return enlace;
}

function validarEnlace(valor, fila) {
    if (valor == null || (typeof valor === 'string' && !valor.trim())) return null;
    const enlace = enlacePublico(valor);
    if (!enlace || [...enlace].length > 255) {
        const origen = fila ? ` en la fila ${fila}` : '';
        throw Object.assign(
            new Error(`El enlace a las reglas${origen} debe ser una URL HTTP o HTTPS de hasta 255 caracteres.`),
            { status: 400 }
        );
    }
    return enlace;
}

module.exports = { enlacePublico, validarEnlace };
