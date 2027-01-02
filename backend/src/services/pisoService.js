const { Piso, Mesa, sequelize } = require('../models');
const { errorConEstado } = require('../utils/orderUtils');
const { soloCampos } = require('../utils/soloCampos');

const CAMPOS = ['nombre', 'numero', 'activo'];

async function crearPiso(datos) {
    return await Piso.create(soloCampos(datos, CAMPOS));
}

async function listarPisos(soloActivos = false) {
    const where = {};
    if (soloActivos) {
        where.activo = true;
    }

    return await Piso.findAll({
        where,
        order: [['numero', 'ASC']]
    });
}

// RF-03 y RN-09 (#48): los pisos no se borran, se desactivan, y no se desactiva un piso con mesas
// activas (primero se desactivan sus mesas, con sus propias reglas). El piso se bloquea (FOR UPDATE):
// quien activa o agrega una mesa en él lo bloquea con FOR SHARE (mesaService), así que los dos
// cambios van uno detrás del otro y el conteo de mesas ve la que se activó antes.
async function actualizarPiso(id, datos) {
    return sequelize.transaction(async (t) => {
        const piso = await Piso.findByPk(id, { transaction: t, lock: t.LOCK.UPDATE });
        if (!piso) return null;

        const estabaActivo = Boolean(piso.activo);
        piso.set(soloCampos(datos, CAMPOS));
        if (estabaActivo && !piso.activo) {
            const activas = await Mesa.count({ where: { piso_id: piso.id, activo: true }, transaction: t });
            if (activas > 0) {
                const error = errorConEstado(
                    409,
                    `El piso tiene ${activas === 1 ? 'una mesa activa' : `${activas} mesas activas`}: ` +
                        'desactívalas antes de desactivar el piso.'
                );
                error.datos = { codigo: 'PISO_CON_MESAS_ACTIVAS', mesas_activas: activas };
                throw error;
            }
        }

        return piso.save({ transaction: t });
    });
}

module.exports = {
    crearPiso,
    listarPisos,
    actualizarPiso
};
