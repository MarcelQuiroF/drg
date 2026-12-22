'use strict';

// Las cuentas de dinero del cobro (#36) viven en frontend/js/compartido/dinero.js: un módulo ES que
// también usa la caja para cobrar sin internet (#316, ADR-016 decisión 5). Está en frontend/ porque el
// navegador solo carga lo que esa carpeta publica; Node 26 lo carga con require(). Hay una sola copia.
module.exports = require('../../../frontend/js/compartido/dinero.js');
