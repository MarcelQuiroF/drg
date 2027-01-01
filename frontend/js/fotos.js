export function dimensionesFoto(ancho, alto) {
    const escala = Math.min(1, 800 / Math.max(ancho, alto));
    return [ancho, alto].map((lado) => Math.max(1, Math.round(lado * escala)));
}

// Validar antes del canvas: también sabe convertir otros formatos, como GIF.
export function firmaAdmitida(bytes) {
    const coincide = (inicio, ...firma) => firma.every((valor, i) => bytes[inicio + i] === valor);
    return (
        coincide(0, 255, 216, 255) ||
        coincide(0, 137, 80, 78, 71, 13, 10, 26, 10) ||
        (coincide(0, 82, 73, 70, 70) && coincide(8, 87, 69, 66, 80))
    );
}

export function crearSubida(subir) {
    const rutas = new WeakMap();
    return async (archivo) => {
        if (!rutas.has(archivo)) rutas.set(archivo, await subir(archivo));
        return rutas.get(archivo);
    };
}

export async function reducirFoto(archivo) {
    const bytes = new Uint8Array(await archivo.slice(0, 12).arrayBuffer());
    if (!firmaAdmitida(bytes)) throw new Error('Elige una foto JPG, PNG o WebP.');
    const imagen = await createImageBitmap(archivo, { imageOrientation: 'from-image' });
    const lienzo = document.createElement('canvas');
    const contexto = lienzo.getContext('2d');
    try {
        [lienzo.width, lienzo.height] = dimensionesFoto(imagen.width, imagen.height);
        contexto.drawImage(imagen, 0, 0, lienzo.width, lienzo.height);
    } finally {
        imagen.close();
    }
    const convertir = (tipo) => new Promise((resolve) => lienzo.toBlob(resolve, tipo, 0.85));
    const webp = await convertir('image/webp');
    if (webp?.type === 'image/webp') return webp;
    contexto.globalCompositeOperation = 'destination-over';
    contexto.fillStyle = 'white';
    contexto.fillRect(0, 0, lienzo.width, lienzo.height);
    return convertir('image/jpeg');
}
