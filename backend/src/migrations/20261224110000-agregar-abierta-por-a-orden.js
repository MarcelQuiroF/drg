'use strict';

// #46 (RF-13): la orden guarda qué empleado la abrió.
//
// `orden.abierta_por`: FK a `empleado`, RESTRICT (es historial, #28), con el mismo nombre que
// `jornada.abierta_por`. Admite nulos porque las órdenes que ya existen no guardaron ese dato: quedan en
// NULL y el panel dice "sin registro". No se deduce de quién cobró o envió un pedido: puede ser otra
// persona. Desde ahora la app la llena siempre, con la sesión.
//
// down: quita la columna y su índice. Se pierde quién abrió cada orden (lo dice el PR); nada más cambia.

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await queryInterface.sequelize.query(
                `ALTER TABLE orden ADD COLUMN abierta_por INTEGER
                     CONSTRAINT orden_abierta_por_fkey REFERENCES empleado (id) ON UPDATE CASCADE ON DELETE RESTRICT;
                 CREATE INDEX orden_abierta_por ON orden (abierta_por);`,
                { transaction }
            );
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await queryInterface.sequelize.query(
                `DROP INDEX orden_abierta_por;
                 ALTER TABLE orden DROP COLUMN abierta_por;`,
                { transaction }
            );
        });
    }
};
