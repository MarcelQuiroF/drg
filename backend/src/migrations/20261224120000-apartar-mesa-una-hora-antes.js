'use strict';

// #51 (RN-12, P-05): la mesa se aparta 1 hora antes de la reserva, como respondió el dueño en la entrevista. Hasta
// ahora `ventana_llegada` valía 30 min, un valor de prueba (#98).
//
// Solo cambia el valor si nadie lo tocó: si el local ya lo ajustó desde la pantalla (hay un cambio anotado en
// configuracion_cambio), se queda con el suyo. down: vuelve a 30 con la misma condición.
const cambiar = (queryInterface, de, a) =>
    queryInterface.sequelize.query(
        `UPDATE configuracion SET valor = :a, "updatedAt" = now()
         WHERE clave = 'ventana_llegada' AND valor = :de
           AND NOT EXISTS (SELECT 1 FROM configuracion_cambio WHERE clave = 'ventana_llegada')`,
        { replacements: { de, a } }
    );

module.exports = {
    up: (queryInterface) => cambiar(queryInterface, '30', '60'),
    down: (queryInterface) => cambiar(queryInterface, '60', '30')
};
