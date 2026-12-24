'use strict';

/**
 * #386 (RF-65, ADR-019): los celulares que reciben el aviso de "Listo" con la app del personal minimizada.
 *
 * Cada fila es la suscripción Web Push de un celular: a qué dirección se le envía (`endpoint`) y con qué claves
 * se cifra (`p256dh` y `auth`). Las crea el navegador al dar permiso.
 *
 * - `endpoint` ÚNICO (`suscripcion_aviso_endpoint_unico`): el mismo celular es una sola fila. Si entra otro
 *   empleado, la fila pasa a ser suya.
 * - `sesion` y `vence_en`: la sesión con la que se activó. Se avisa solo si `sesion` sigue siendo
 *   `empleado.sesion_pedidos` (#191) y no venció. Salir, desactivar al empleado o cambiar su contraseña ya cambian
 *   ese identificador, así que cortan los avisos sin tocar esta tabla.
 * - FK con CASCADE: no es historial, no sirve sin su empleado.
 * - Sin borrado lógico: una suscripción que ya no vale se borra.
 *
 * `down` borra la tabla: cada celular vuelve a suscribirse solo la próxima vez que se abre la app.
 */

module.exports = {
    async up(queryInterface, Sequelize) {
        await queryInterface.sequelize.transaction(async (transaction) => {
            const fecha = { type: Sequelize.DATE, allowNull: false };
            await queryInterface.createTable(
                'suscripcion_aviso',
                {
                    id: { allowNull: false, autoIncrement: true, primaryKey: true, type: Sequelize.INTEGER },
                    empleado_id: {
                        type: Sequelize.INTEGER,
                        allowNull: false,
                        references: { model: 'empleado', key: 'id' },
                        onUpdate: 'CASCADE',
                        onDelete: 'CASCADE'
                    },
                    endpoint: { type: Sequelize.STRING(1024), allowNull: false },
                    p256dh: { type: Sequelize.STRING(100), allowNull: false },
                    auth: { type: Sequelize.STRING(30), allowNull: false },
                    sesion: { type: Sequelize.UUID, allowNull: false },
                    vence_en: fecha,
                    createdAt: { ...fecha, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') },
                    updatedAt: { ...fecha, defaultValue: Sequelize.literal('CURRENT_TIMESTAMP') }
                },
                { transaction }
            );
            await queryInterface.sequelize.query(
                `ALTER TABLE suscripcion_aviso ADD CONSTRAINT suscripcion_aviso_endpoint_unico UNIQUE (endpoint);
                 CREATE INDEX suscripcion_aviso_empleado ON suscripcion_aviso (empleado_id);`,
                { transaction }
            );
        });
    },

    async down(queryInterface) {
        await queryInterface.dropTable('suscripcion_aviso');
    }
};
