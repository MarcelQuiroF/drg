const multer = require('multer');
const xlsx = require('xlsx');
const httpCodes = require('../utils/httpCodes');

const limite = 2 * 1024 * 1024;

function errorArchivo(mensaje, estado = httpCodes.BAD_REQUEST.code) {
    return Object.assign(new Error(mensaje), { status: estado });
}

const subir = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: limite, files: 1, fields: 0 },
    fileFilter(req, archivo, fin) {
        if (!/\.xlsx$/i.test(archivo.originalname)) return fin(errorArchivo('Solo se admiten archivos .xlsx.'));
        fin(null, true);
    }
}).single('archivoExcel');

function recibirExcel(req, res, next) {
    subir(req, res, (error) => {
        if (error?.code === 'LIMIT_FILE_SIZE') {
            return next(errorArchivo('El archivo supera el límite de 2 MB.', httpCodes.PAYLOAD_TOO_LARGE.code));
        }
        if (error?.status) return next(error);
        if (error || !req.file) {
            return next(errorArchivo('Envía un solo archivo .xlsx en el campo archivoExcel.'));
        }

        const invalido = errorArchivo('El archivo está dañado o no es un libro .xlsx válido.');
        if (!req.file.buffer.subarray(0, 4).equals(Buffer.from('PK\x03\x04'))) return next(invalido);
        try {
            // SheetJS también interpreta texto, XLS y ODS. Verificar el tipo de libro declarado en el ZIP.
            const libro = xlsx.read(req.file.buffer, { type: 'buffer', bookFiles: true });
            const tipos = libro.files?.['[Content_Types].xml']?.content;
            const hoja = libro.Sheets?.[libro.SheetNames[0]];
            if (
                !hoja ||
                !tipos ||
                !Buffer.from(tipos).includes(
                    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml'
                )
            ) {
                return next(invalido);
            }
            req.filasExcel = xlsx.utils.sheet_to_json(hoja);
        } catch {
            return next(invalido);
        }
        if (!req.filasExcel.length) {
            return next(errorArchivo('La planilla está vacía: no tiene datos debajo de los encabezados.'));
        }
        next();
    });
}

module.exports = recibirExcel;
