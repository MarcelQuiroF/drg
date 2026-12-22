'use strict';

// El cálculo único del total (#248) vive en frontend/js/compartido/totales.js: un módulo ES que
// también usa la caja para cobrar sin internet (#316, ADR-016 decisión 5). Está en frontend/ porque el
// navegador solo carga lo que esa carpeta publica; Node 26 lo carga con require(). Hay una sola copia.
module.exports = require('../../../frontend/js/compartido/totales.js');
