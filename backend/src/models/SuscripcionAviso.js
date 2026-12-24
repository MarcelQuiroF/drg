'use strict';

// Un celular que recibe el aviso de "Listo" con la app minimizada (#386, RF-65, ADR-019). `endpoint`, `p256dh` y
// `auth` los da el navegador; ninguna respuesta de la API los devuelve: con ellos se le puede escribir a ese celular.
module.exports = (sequelize, DataTypes) => {
    return sequelize.define(
        'SuscripcionAviso',
        {
            empleado_id: { type: DataTypes.INTEGER, allowNull: false },
            endpoint: { type: DataTypes.STRING(1024), allowNull: false, unique: 'suscripcion_aviso_endpoint_unico' },
            p256dh: { type: DataTypes.STRING(100), allowNull: false },
            auth: { type: DataTypes.STRING(30), allowNull: false },
            sesion: { type: DataTypes.UUID, allowNull: false },
            vence_en: { type: DataTypes.DATE, allowNull: false }
        },
        { tableName: 'suscripcion_aviso' }
    );
};
