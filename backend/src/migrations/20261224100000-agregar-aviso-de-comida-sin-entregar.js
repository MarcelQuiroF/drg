'use strict';

// #346 (RF-64): el interruptor del aviso de comida sin entregar al cerrar el día, encendido (⚠ valor de
// prueba, P-60). Se inserta aquí porque en producción el seed no se corre. Si la clave ya existe, se queda
// con su valor.
//
// down: borra la clave y su historial de cambios (configuracion_cambio). No toca las demás claves.

const CLAVE = {
    clave: 'avisar_comida_sin_entregar',
    tipo: 'OPCION',
    valor: 'SI',
    descripcion: 'Avisar al cerrar el día si quedó comida sin entregar: SI o NO (valor de prueba, P-60)'
};

module.exports = {
    async up(queryInterface) {
        await queryInterface.sequelize.query(
            `INSERT INTO configuracion (clave, tipo, valor, descripcion, "createdAt", "updatedAt")
             VALUES (:clave, :tipo, :valor, :descripcion, now(), now())
             ON CONFLICT (clave) DO NOTHING`,
            { replacements: CLAVE }
        );
    },

    async down(queryInterface) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            for (const tabla of ['configuracion_cambio', 'configuracion']) {
                await queryInterface.sequelize.query(`DELETE FROM ${tabla} WHERE clave = :clave`, {
                    replacements: { clave: CLAVE.clave },
                    transaction
                });
            }
        });
    }
};
