'use strict';

// #191 (RF-74): cerrar una sesión de verdad. El token de sesión lleva el identificador que tenía el
// empleado al iniciar sesión, y cada petición lo compara con el de su fila. Cambiar el de la fila deja
// sin valor todos los tokens emitidos antes.
//
// Son dos, uno por aplicación: `sesion_web` (la caja y el panel) y `sesion_pedidos` (la PWA del
// personal, #200). Así, el mesero que cobra en la caja y pulsa "Salir" no pierde la sesión de su celular.
//
// gen_random_uuid() viene con PostgreSQL desde la versión 13 y es volátil: cada fila que ya existe recibe
// un valor distinto. NOT NULL con DEFAULT, para que una fila nunca quede sin identificador, aunque se
// inserte sin pasar por la aplicación (el seed).
//
// Efecto al desplegar: los tokens de antes no llevan identificador, así que todos vuelven a iniciar
// sesión una vez.
// `down`: quita las columnas. Solo se pierden los identificadores: ningún dato del empleado.

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.query(
            `ALTER TABLE empleado
                 ADD COLUMN sesion_web UUID NOT NULL DEFAULT gen_random_uuid(),
                 ADD COLUMN sesion_pedidos UUID NOT NULL DEFAULT gen_random_uuid();`
        );
    },

    async down(queryInterface) {
        await queryInterface.sequelize.query(
            'ALTER TABLE empleado DROP COLUMN sesion_pedidos, DROP COLUMN sesion_web;'
        );
    }
};
