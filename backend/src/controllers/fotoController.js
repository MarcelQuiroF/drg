const almacenFotos = require('../services/almacenFotos');
exports.crear = async (req, res, next) => {
    try {
        const imagen = await almacenFotos.guardar(req.file.buffer);
        res.status(201).json({ imagen });
    } catch (error) {
        next(error);
    }
};
