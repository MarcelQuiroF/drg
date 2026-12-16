'use strict';

// Lee docs/03_diseno/permisos.md, que es la especificación de los permisos (ADR-008). Lo usan
// las pruebas de tests/auth/: así la matriz de pruebas sale siempre del documento.
const fs = require('fs');
const path = require('path');

const ARCHIVO = path.join(__dirname, '..', '..', '..', 'docs', '03_diseno', 'permisos.md');
// COCINA y CAFETERIA desde #200
const ROLES = ['ADMIN', 'CAJERO', 'MESERO', 'COCINA', 'CAFETERIA'];

const celdas = (linea) =>
    linea
        .replace(/^\||\|$/g, '')
        .split('|')
        .map((c) => c.trim());

const sinComillas = (texto) => texto.replace(/`/g, '');

// ✅ / 🌐: sí. ❌: no. El ⚠ de "valor de prueba" no cambia nada.
const permite = (celda) => /✅|🌐/.test(celda);

function leerLineas() {
    return fs.readFileSync(ARCHIVO, 'utf8').split('\n');
}

// Filas de la matriz: | Método | Ruta | Permiso | ADMIN | CAJERO | MESERO | COCINA | CAFETERIA | Notas |
// Una ruta puede pedir varios permisos, en el orden en que los revisa (#249): "`ordenes.descontar` y
// `puntos.canjear`". `permisos` es esa lista; `permiso`, el texto de la celda.
function leerMatriz() {
    return leerLineas()
        .filter((linea) => /^\| (GET|POST|PUT|PATCH|DELETE) \|/.test(linea))
        .map((linea) => {
            const [metodo, ruta, permiso, ...columnas] = celdas(linea);
            return {
                metodo,
                ruta: sinComillas(ruta),
                permiso: sinComillas(permiso),
                permisos: sinComillas(permiso).split(/\s+y\s+/),
                permite: Object.fromEntries(ROLES.map((rol, i) => [rol, permite(columnas[i])]))
            };
        });
}

// Tabla "Catálogo de permisos":
// | `permiso` | Qué permite | CAJERO | MESERO | COCINA | CAFETERIA | PWA (`pedidos`) |
// La última columna es el alcance de sesión `pedidos` (#200).
function leerCatalogo() {
    const lineas = leerLineas();
    const inicio = lineas.findIndex((l) => l.startsWith('### Catálogo de permisos'));
    const catalogo = {};
    for (const linea of lineas.slice(inicio + 1)) {
        if (/^#/.test(linea)) break;
        const m = /^\| `([a-z_]+\.[a-z_]+)` \|/.exec(linea);
        if (!m) continue;
        const [, descripcion, cajero, mesero, cocina, cafeteria, pedidos] = celdas(linea);
        catalogo[m[1]] = {
            descripcion,
            CAJERO: permite(cajero),
            MESERO: permite(mesero),
            COCINA: permite(cocina),
            CAFETERIA: permite(cafeteria),
            pedidos: permite(pedidos)
        };
    }
    return catalogo;
}

const esPublica = (fila) => /público/.test(fila.permiso);
const soloSesion = (fila) => /solo sesión/.test(fila.permiso);

/**
 * El primer permiso de la fila que no tiene el rol (o, con `pedidos`, la sesión de la PWA), en el orden
 * en que la ruta los revisa: es el que nombra el 403. null si los tiene todos.
 * @returns {{ permiso: string, falta: 'ROL' | 'ALCANCE' } | null}
 */
function permisoQueFalta(fila, rol, catalogo, { pedidos = false } = {}) {
    for (const permiso of fila.permisos) {
        if (rol !== 'ADMIN' && !catalogo[permiso]?.[rol]) return { permiso, falta: 'ROL' };
        if (pedidos && !catalogo[permiso]?.pedidos) return { permiso, falta: 'ALCANCE' };
    }
    return null;
}

module.exports = { ROLES, leerMatriz, leerCatalogo, esPublica, soloSesion, permisoQueFalta };
