export function desfase(fecha, inicio, fin) {
    const servidor = Date.parse(fecha);
    return Number.isFinite(servidor) ? servidor - (inicio + fin) / 2 : null;
}

// Una acción durante la descarga exige otra foto al terminar, nunca dos escrituras en paralelo.
export function crearActualizador({ habilitada, pedir, guardar, fallo }) {
    let ocupado = false;
    let pendiente = false;
    return async function actualizar() {
        if (!habilitada()) return;
        if (ocupado) {
            pendiente = true;
            return;
        }
        ocupado = true;
        try {
            do {
                pendiente = false;
                try {
                    const registro = await pedir();
                    if (registro && habilitada()) await guardar(registro);
                } catch (error) {
                    await fallo(error);
                }
            } while (pendiente && habilitada());
        } finally {
            ocupado = false;
        }
    };
}

export async function sinServidor(solicitar) {
    try {
        const respuesta = await solicitar('/api/v1/salud', { cache: 'no-store', signal: AbortSignal.timeout(5000) });
        return !respuesta.ok || (await respuesta.json()).estado !== 'ok';
    } catch {
        return true;
    }
}

export function fotoLocal(registro) {
    return new Promise((resolve, reject) => {
        const apertura = indexedDB.open('drg-caja', 1);
        apertura.onupgradeneeded = () => apertura.result.createObjectStore('fotos');
        apertura.onerror = () => reject(apertura.error);
        apertura.onsuccess = () => {
            const db = apertura.result;
            const tx = db.transaction('fotos', registro ? 'readwrite' : 'readonly');
            const almacen = tx.objectStore('fotos');
            const lectura = almacen.get('actual');
            lectura.onsuccess = () => {
                // Otra pestaña puede haber recibido una foto más reciente.
                if (registro && (!lectura.result || registro.foto.hora_servidor >= lectura.result.foto.hora_servidor)) {
                    almacen.put(registro, 'actual');
                }
            };
            tx.oncomplete = () => resolve(lectura.result);
            tx.onabort = () => reject(tx.error);
            db.close();
        };
    });
}
