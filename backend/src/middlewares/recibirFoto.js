const multer = require('multer');
const AppError = require('../utils/AppError');
const limite = 2 * 1024 * 1024;
// Multer corta al alcanzar el límite. El byte adicional permite aceptar exactamente 2 MB.
const subir = multer({ storage: multer.memoryStorage(), limits: { fileSize: limite + 1, files: 1, fields: 0 } }).single(
    'foto'
);
module.exports = function recibirFoto(req, res, next) {
    subir(req, res, (error) => {
        if (error?.code === 'LIMIT_FILE_SIZE' || req.file?.size > limite)
            return next(new AppError(413, 'La foto supera el límite de 2 MB.'));
        if (error || !req.file) return next(new AppError(400, 'Envía una sola foto en el campo foto.'));
        next();
    });
};
