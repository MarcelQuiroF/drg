'use strict';

// #250 (plan de #244, decisión D8; ADR-015): la orden guarda de qué reserva vino.
//
// - `orden.reserva_id`: la reserva que pasó a LLEGO al abrir esta orden (registrarLlegadaAutomatica).
//   NULL si la orden no vino de una reserva. Las órdenes que ya existen quedan en NULL: no se adivina
//   por mesa y hora, porque mover la orden o cambiar las ventanas de reserva lo vuelven falso (D8).
//   FK RESTRICT: la reserva es historial (#28); la API no borra reservas, las cancela.
// - "Una reserva queda en una sola orden vigente" es una regla de "no puede haber dos" y va en la base
//   (AGENTS.md): índice único parcial `orden_una_por_reserva` entre las órdenes sin `deletedAt`. Una
//   orden borrada (borrado lógico) no cuenta. El bloqueo de la mesa y de la reserva lo cumple primero;
//   el índice es la red.
//
// down: borra la columna y el índice. Se pierde de qué reserva vino cada orden (lo dice el PR); no
// cambia ningún total, estado ni reserva.

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await queryInterface.sequelize.query(
                `ALTER TABLE orden ADD COLUMN reserva_id INTEGER
                     CONSTRAINT orden_reserva_id_fkey REFERENCES reserva (id) ON UPDATE CASCADE ON DELETE RESTRICT;
                 CREATE UNIQUE INDEX orden_una_por_reserva ON orden (reserva_id)
                     WHERE reserva_id IS NOT NULL AND "deletedAt" IS NULL;`,
                { transaction }
            );
        });
    },

    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            await queryInterface.sequelize.query(
                `DROP INDEX orden_una_por_reserva;
                 ALTER TABLE orden DROP COLUMN reserva_id;`,
                { transaction }
            );
        });
    }
};
