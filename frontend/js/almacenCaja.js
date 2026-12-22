// El almacén de la caja en IndexedDB (#285, #312): la foto del servidor, la cola de operaciones sin
// internet y los ids que les tocaron a los UUID ya subidos. Cada función es UNA transacción: así dos
// pestañas no se pisan, y la foto y la cola nunca quedan a medias.
import { mapaVacio } from './colaCaja.js';

function abrir() {
    return new Promise((resolve, reject) => {
        const apertura = indexedDB.open('drg-caja', 2);
        apertura.onupgradeneeded = () => {
            const db = apertura.result;
            if (!db.objectStoreNames.contains('fotos')) db.createObjectStore('fotos');
            // `n` crece solo: es el orden en que pasaron las cosas
            if (!db.objectStoreNames.contains('cola'))
                db.createObjectStore('cola', { keyPath: 'n', autoIncrement: true });
        };
        apertura.onerror = () => reject(apertura.error);
        apertura.onsuccess = () => {
            const db = apertura.result;
            db.onversionchange = () => db.close();
            resolve(db);
        };
    });
}

// Lee la foto, la cola y el mapa, y le da los tres a `trabajo`, que puede escribir en la misma
// transacción. Si `trabajo` lanza, no se escribe nada.
async function transaccion(modo, trabajo) {
    const db = await abrir();
    return new Promise((resolve, reject) => {
        const tx = db.transaction(['fotos', 'cola'], modo);
        const fotos = tx.objectStore('fotos');
        const cola = tx.objectStore('cola');
        const leidas = [fotos.get('actual'), cola.getAll(), fotos.get('mapa')];
        let resultado;
        let fallo = null;
        // Las peticiones terminan en orden: al llegar la última, las tres tienen su resultado
        leidas[2].onsuccess = () => {
            try {
                const datos = {
                    registro: leidas[0].result,
                    cola: leidas[1].result,
                    mapa: leidas[2].result ?? mapaVacio()
                };
                resultado = trabajo(datos, { fotos, cola });
            } catch (error) {
                fallo = error;
                tx.abort();
            }
        };
        tx.oncomplete = () => resolve(resultado);
        tx.onabort = () => reject(fallo ?? tx.error);
        db.close();
    });
}

export const leerCaja = () => transaccion('readonly', (datos) => datos);

// Con operaciones sin subir la foto no se cambia: la pantalla es esa foto con la cola encima, y una foto
// más nueva podría traer ya algo que está en la cola y mostrarlo dos veces.
export const guardarFoto = (registro) =>
    transaccion('readwrite', ({ registro: actual, cola: pendientes }, { fotos }) => {
        // Otra pestaña puede haber recibido una foto más reciente
        if (pendientes.length > 0 || (actual && registro.foto.hora_servidor < actual.foto.hora_servidor)) return false;
        fotos.put(registro, 'actual');
        return true;
    });

/** `armar(datos)` devuelve las operaciones nuevas, ya completas; se agregan al final de la cola. */
export const agregarOperaciones = (armar) =>
    transaccion('readwrite', (datos, { cola }) => {
        const nuevas = armar(datos);
        for (const operacion of nuevas) cola.add(operacion);
        return nuevas.length;
    });

// Lo subido sale de la cola y entra la foto nueva, todo junto
export const confirmarSubida = ({ claves, registro, mapa }) =>
    transaccion('readwrite', ({ cola: pendientes }, { fotos, cola }) => {
        const subidas = new Set(claves);
        for (const operacion of pendientes) if (subidas.has(operacion.clave)) cola.delete(operacion.n);
        fotos.put(registro, 'actual');
        fotos.put(mapa, 'mapa');
    });
