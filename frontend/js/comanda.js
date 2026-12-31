// Impresión de la comanda con historial (#293, RF-15), sin DOM para poder probarla con node --test.
// Lo impreso y lo pendiente de cada línea los da la API (GET /ordenes/:id/impresiones): la pantalla
// solo arma lo que el personal eligió y lo manda con una clave (UUID) que reusa si tiene que reintentar.

export const ZONAS = Object.freeze([
    Object.freeze({ zona: 'COCINA', id: 'cocina', titulo: 'Cocina' }),
    Object.freeze({ zona: 'CAFETERIA', id: 'cafeteria', titulo: 'Cafetería' })
]);

/** "Cocina" o "Cafetería" */
export const nombreDeZona = (zona) => ZONAS.find((z) => z.zona === zona)?.titulo ?? 'Cocina';

export const lineasDeZona = (lineas, zona) => lineas.filter((l) => l.zona === zona);

/**
 * Cuerpo de POST /ordenes/:id/impresiones con lo elegido de una zona.
 * @param {object} p
 * @param {string} p.clave      UUID de esta impresión (el mismo en cada reintento)
 * @param {string} p.zona       COCINA o CAFETERIA
 * @param {Array}  p.lineas     las líneas de GET /ordenes/:id/impresiones
 * @param {object} p.seleccion  id de línea → unidades elegidas
 * @throws {Error} si no se eligió nada (RF-15) o si una cantidad no vale
 */
export function armarImpresion({ clave, zona, lineas, seleccion }) {
    const elegidas = [];
    for (const linea of lineasDeZona(lineas, zona)) {
        const valor = seleccion[linea.id];
        const cantidad = valor === undefined || valor === '' ? 0 : Number(valor);
        if (!Number.isInteger(cantidad) || cantidad < 0) {
            throw new Error(`"${linea.nombre}": la cantidad tiene que ser un número entero.`);
        }
        if (cantidad > linea.pendiente) {
            throw new Error(`"${linea.nombre}": solo quedan ${linea.pendiente} sin imprimir.`);
        }
        if (cantidad > 0) elegidas.push({ linea: linea.id, cantidad });
    }
    if (elegidas.length === 0) throw new Error('Elige al menos un producto para imprimir.');
    return { clave, zona, lineas: elegidas };
}

export const pendienteDe = (lineas) => lineas.reduce((suma, l) => suma + l.pendiente, 0);

// El control − «1 de 1» + de una línea: lo elegido sobre lo que falta imprimir
export const pasoDeLinea = (linea, elegido) => ({
    texto: `${elegido} de ${linea.pendiente}`,
    menos: elegido > 0,
    mas: elegido < linea.pendiente
});

export const textoSalidas = (cantidad) => (cantidad === 1 ? 'Ya salió 1' : `Ya salieron ${cantidad}`);

const COMO_REPETIR = 'Si se perdió un papel, toca Desmarcar para imprimirlo otra vez.';

// La frase de arriba: cómo funciona la pantalla o, con los botones apagados, por qué
export function textoAyuda(lineas) {
    if (lineas.length === 0) return 'La orden no tiene productos para imprimir.';
    if (pendienteDe(lineas) === 0) return `No queda nada por imprimir: ya salió todo. ${COMO_REPETIR}`;
    return `Se imprime lo que todavía no salió. ${COMO_REPETIR}`;
}

// Cuerpo de POST /ordenes/:id/impresiones/desmarcar: desmarca todo lo impreso de una línea
export function armarDesmarcado({ clave, linea }) {
    if (!(linea.cantidad_impresa > 0)) throw new Error('No hay nada impreso para desmarcar.');
    return { clave, zona: linea.zona, lineas: [{ linea: linea.id, cantidad: linea.cantidad_impresa }] };
}

// Texto para la persona a partir de la respuesta de error de la API
export function mensajeDeError(cuerpo = {}) {
    switch (cuerpo.codigo) {
        case 'SUPERA_PENDIENTE':
            return 'Parte de esto ya se imprimió (quizás desde otro equipo). Se actualizó la lista: revisa y vuelve a imprimir.';
        case 'SUPERA_IMPRESO':
            return 'Ya se desmarcó desde otro equipo. Se actualizó la lista.';
        case 'LINEA_DE_OTRA_ORDEN':
            return 'Un producto ya no está en la orden. Se actualizó la lista.';
        case 'LINEA_DE_OTRA_ZONA':
            return 'Un producto cambió de zona. Se actualizó la lista.';
        default:
            return cuerpo.message || 'No se pudo registrar la impresión.';
    }
}

export const textoTipo = (tipo) => (tipo === 'DESMARCADO' ? 'Desmarcado' : 'Impreso');
