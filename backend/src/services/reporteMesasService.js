const { Mesa, Piso, Orden } = require('../models');

async function ocupacionActual() {
    // Sequelize agrupa las órdenes por mesa en una sola consulta.
    const mesas = await Mesa.findAll({
        attributes: ['id'],
        where: { activo: true },
        include: [
            { model: Piso, attributes: [], where: { activo: true } },
            { model: Orden, attributes: ['id'], where: { finalizado: false }, required: false }
        ]
    });
    return { ocupadas: mesas.filter((mesa) => mesa.Ordens.length > 0).length, total: mesas.length };
}

module.exports = { ocupacionActual };
