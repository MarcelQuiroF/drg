'use strict';

// Detecta consultas en paralelo por una misma conexión (#498). Una transacción es una sola conexión y
// PostgreSQL la atiende de a una consulta: un Promise.all dentro de una transacción no gana tiempo, y pg 9
// deja de permitirlo. pg 8 solo avisa, una vez por proceso y recién con la tercera consulta a la vez; esto
// encuentra todas, desde la segunda, y dice de dónde salen. Fuera de una transacción, cada consulta de un
// Promise.all toma su propia conexión del pool: eso está bien y no se marca.
const path = require('path');
const { Client } = require('pg');

const RAIZ = path.join(__dirname, '..', '..');
const encontradas = [];

// Las líneas de la pila que son del proyecto, para saber qué función la lanzó
function origen() {
    const limite = Error.stackTraceLimit;
    Error.stackTraceLimit = 50;
    const lineas = new Error().stack.split('\n');
    Error.stackTraceLimit = limite;
    return lineas.filter((l) => l.includes(RAIZ) && !l.includes('node_modules') && !l.includes(__filename));
}

function vigilarConsultas() {
    const consultar = Client.prototype.query;
    Client.prototype.query = function (...args) {
        // `_activeQuery` y `_queryQueue` son internos de pg: si cambian de nombre, falla
        // infraestructura/consultasEnParalelo.test.js
        if (this._activeQuery || this._queryQueue.length > 0) {
            const sql = String(args[0]?.text ?? args[0]).slice(0, 120);
            encontradas.push(`${sql}…\n${origen().join('\n')}`);
        }
        return consultar.apply(this, args);
    };
}

// Las encontradas desde la última vez; deja la lista vacía
const tomarEncontradas = () => encontradas.splice(0);

function comprobarConsultas() {
    const lista = tomarEncontradas();
    if (lista.length === 0) return;
    throw new Error(
        `${lista.length} consulta(s) en paralelo por la misma conexión. Dentro de una transacción van una ` +
            `detrás de otra, con await y sin Promise.all ni "separate: true" (#498). La primera:\n${lista[0]}`
    );
}

module.exports = { vigilarConsultas, comprobarConsultas, tomarEncontradas };
