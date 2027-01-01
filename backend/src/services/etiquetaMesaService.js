// Cómo se llama una mesa en pantallas, avisos y mensajes (#521): "Mesa 1", por su número y no por el nombre que le
// puso el administrador. Si otra mesa activa tiene el mismo número (en otro piso: dentro de un piso no se repite),
// se agrega el piso: "Mesa 1 · Primer Piso". Lo decide el servidor porque una respuesta suele traer una sola mesa, y
// para saber si el número se repite hay que mirarlas todas.
const { Mesa, Piso } = require('../models');

// Devuelve la función id de mesa → texto. Con una sola consulta, que usa la transacción de quien llama.
async function etiquetasDeMesas({ transaction } = {}) {
    // paranoid: false, el historial sigue nombrando mesas y pisos borrados
    const mesas = await Mesa.findAll({
        attributes: ['id', 'numero', 'activo', 'deletedAt'],
        include: [{ model: Piso, attributes: ['nombre'], paranoid: false }],
        paranoid: false,
        transaction
    });
    const porId = new Map(mesas.map((mesa) => [mesa.id, mesa]));
    const enUso = mesas.filter((mesa) => mesa.activo && !mesa.deletedAt);
    return (id) => {
        const mesa = porId.get(id);
        if (!mesa) return null;
        const repetido = enUso.some((otra) => otra.id !== mesa.id && otra.numero === mesa.numero);
        return [`Mesa ${mesa.numero}`, repetido ? mesa.Piso?.nombre : null].filter(Boolean).join(' · ');
    };
}

/**
 * Agrega `etiqueta` a cada mesa (instancia de Sequelize u objeto, con `id`), en el mismo lugar. Acepta huecos
 * (una orden sin mesa) y no consulta nada si no hay ninguna.
 */
async function etiquetarMesas(mesas, opciones) {
    const presentes = mesas.filter(Boolean);
    if (presentes.length === 0) return;
    const etiquetaDe = await etiquetasDeMesas(opciones);
    for (const mesa of presentes) {
        const etiqueta = etiquetaDe(mesa.id);
        if (typeof mesa.setDataValue === 'function') mesa.setDataValue('etiqueta', etiqueta);
        else mesa.etiqueta = etiqueta;
    }
}

module.exports = { etiquetasDeMesas, etiquetarMesas };
