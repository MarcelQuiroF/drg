'use strict';

// La regla de los teléfonos de los clientes (#164, #392) vive en frontend/puntos/telefono.js: un módulo ES
// que también usan la caja, el panel y la PWA de puntos. Está en frontend/ porque el navegador solo carga lo que
// esa carpeta publica; Node 26 lo carga con require(). Hay una sola copia, como en totales.js.
module.exports = require('../../../frontend/puntos/telefono.js');
