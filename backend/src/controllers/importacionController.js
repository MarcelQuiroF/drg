const { validarEnlace } = require('../utils/enlaceReglas');
const xlsx = require('xlsx');
const { bloquearNombres, validarDuplicado } = require('../services/productoService');
const { bloquearImportacion } = require('../services/juegoService');
const { clave } = require('../utils/claveCatalogo');
const { Producto, Juego, Categoria, sequelize } = require('../models');
const httpCodes = require('../utils/httpCodes');
const AppError = require('../utils/AppError');
const { ZONAS_PRODUCTO, normalizarZona } = require('../config/zonasProducto');
const { buscarPorNombre: buscarTamanoPorNombre } = require('../services/tamanoJuegoService');

function datoInvalido(mensaje) {
    return new AppError(httpCodes.BAD_REQUEST.code, mensaje);
}

function errorImportacion(error, fila) {
    // Solo una operación de fila puede atribuir el fallo a la planilla, nunca el inicio o el commit.
    if (fila !== undefined) {
        if (error.status === 400 || error.status === 409) return datoInvalido(error.message);
        // #554: el mensaje del modelo no sabe de qué fila de la planilla viene
        if (error.name === 'SequelizeValidationError') {
            const motivos = error.errors.map((e) => e.message.replace(/\.$/, '')).join('; ');
            return datoInvalido(`${motivos} (Fila ${fila}).`);
        }
        if (error.name === 'SequelizeUniqueConstraintError') return error;
        // SQLSTATE 22: PostgreSQL rechazó el valor por su tipo, rango o longitud.
        if (error.name === 'SequelizeDatabaseError' && error.parent?.code?.startsWith('22')) {
            return datoInvalido(
                `Dato inválido en la fila ${fila}. Revisa el tipo, el rango y la longitud de los valores.`
            );
        }
    }
    const { code, message } = httpCodes.INTERNAL_SERVER_ERROR;
    return Object.assign(new Error(message, { cause: error }), { status: code });
}

async function informarFallo(t, error, fila, next) {
    if (t && !t.finished) {
        try {
            await t.rollback();
        } catch {
            // Si también falla la reversión, conservar la causa original para el registro.
            return next(errorImportacion(error));
        }
    }
    next(errorImportacion(error, fila));
}

// Un juego solo lleva categorías de juegos y un producto solo de productos (#216), también al importar
function exigirTipo(categoria, tipo, filaReal) {
    if (categoria.tipo === tipo) return;
    const deQue = { JUEGO: 'de juegos', PRODUCTO: 'de productos' };
    throw datoInvalido(
        `La categoría con ID ${categoria.id} ("${categoria.nombre}") es ${deQue[categoria.tipo]}; ` +
            `usa una ${deQue[tipo]} (Fila ${filaReal}).`
    );
}

async function importarProductos(req, res, next) {
    let t;
    let filaReal;
    try {
        t = await sequelize.transaction();
        const rows = req.filasExcel;

        // Todos los nombres de la planilla se bloquean al empezar (#273): un alta o una importación
        // simultánea con el mismo nombre y zona espera a que esta termine
        await bloquearNombres(
            rows.filter((row) => row.nombre),
            t
        );

        for (const [index, row] of rows.entries()) {
            filaReal = index + 2; // +1 del encabezado, +1 porque el array empieza en 0
            const { nombre, zona, precio, imagen, categoria_id } = row;

            if (!nombre || !categoria_id) {
                throw datoInvalido(`Faltan datos obligatorios (nombre o categoria_id) en la fila ${filaReal}.`);
            }

            // La zona es una lista cerrada (#32): antes se importaba cualquier texto y el producto
            // no aparecía en el POS
            if (!ZONAS_PRODUCTO.includes(normalizarZona(zona))) {
                throw datoInvalido(
                    `La zona "${zona ?? ''}" de la fila ${filaReal} no es válida: usa ${ZONAS_PRODUCTO.join(' o ')}.`
                );
            }

            // Verificar si la categoría existe
            const categoria = await Categoria.findByPk(categoria_id, { transaction: t });
            if (!categoria) {
                throw datoInvalido(`La categoría con ID ${categoria_id} no existe (Fila ${filaReal}).`);
            }
            exigirTipo(categoria, 'PRODUCTO', filaReal);

            await validarDuplicado({ nombre, zona }, [categoria.id], t, filaReal);
            const nuevoProducto = await Producto.create({ nombre, zona, precio, imagen }, { transaction: t });

            // Vincular en la tabla intermedia ProductoCategoria
            await nuevoProducto.addCategoria(categoria_id, { transaction: t });
        }

        filaReal = undefined;
        await t.commit();
        res.status(httpCodes.OK.code).json({ message: 'Productos importados con éxito.' });
    } catch (error) {
        await informarFallo(t, error, filaReal, next);
    }
}

async function importarJuegos(req, res, next) {
    let t;
    let filaReal;
    try {
        t = await sequelize.transaction();
        const rows = req.filasExcel;
        // Antes de leer los nombres: si no, dos importaciones a la vez no se ven y duplican los juegos
        await bloquearImportacion(t);
        const existentes = await Juego.findAll({ attributes: ['nombre'], transaction: t });
        const nombres = new Set(existentes.map((juego) => clave(juego.nombre)));
        const omitidos = [];
        let importados = 0;

        for (const [index, row] of rows.entries()) {
            filaReal = index + 2;
            const { nombre, tamano, jugadores_min, jugadores_max, tiempo_partida, enlace, imagen, categoria_id } = row;

            // Desde #37 el precio sale del tamaño: una planilla vieja con la columna precio se rechaza
            // entera, para que nadie crea que se importaron sus precios
            if (Object.prototype.hasOwnProperty.call(row, 'precio')) {
                throw datoInvalido(
                    `La planilla tiene la columna "precio" (fila ${filaReal}): el precio de un juego ahora sale de su tamaño. ` +
                        'Descarga la plantilla nueva y escribe en la columna "tamano" el nombre del tamaño (por ejemplo "Mediano").'
                );
            }

            if (!nombre || !tamano || !jugadores_min || !jugadores_max || !categoria_id) {
                throw datoInvalido(
                    `Faltan datos obligatorios en la fila ${filaReal}. Revisa nombre, tamano, min/max jugadores y categoria_id.`
                );
            }

            const claveNombre = clave(nombre);
            if (nombres.has(claveNombre)) {
                omitidos.push({ nombre: String(nombre), fila: filaReal });
                continue;
            }

            // D2 (decisión de Marcelo, 08/12/2026): el tamaño va por su NOMBRE, sin distinguir mayúsculas
            const tamanoJuego = await buscarTamanoPorNombre(tamano, t);
            if (!tamanoJuego) {
                throw datoInvalido(`El tamaño "${tamano}" de la fila ${filaReal} no existe.`);
            }
            if (!tamanoJuego.activo) {
                throw datoInvalido(`El tamaño "${tamanoJuego.nombre}" de la fila ${filaReal} está desactivado.`);
            }

            const categoria = await Categoria.findByPk(categoria_id, { transaction: t });
            if (!categoria) {
                throw datoInvalido(`La categoría con ID ${categoria_id} no existe (Fila ${filaReal}).`);
            }
            exigirTipo(categoria, 'JUEGO', filaReal);

            const nuevoJuego = await Juego.create(
                {
                    nombre: String(nombre),
                    tamano_id: tamanoJuego.id,
                    jugadores_min,
                    jugadores_max,
                    tiempo_partida,
                    enlace: validarEnlace(enlace, filaReal),
                    imagen
                },
                { transaction: t }
            );

            await nuevoJuego.addCategoria(categoria_id, { transaction: t });
            nombres.add(claveNombre);
            importados += 1;
        }

        filaReal = undefined;
        await t.commit();
        res.status(httpCodes.OK.code).json({ message: 'Juegos importados con éxito.', importados, omitidos });
    } catch (error) {
        await informarFallo(t, error, filaReal, next);
    }
}

function enviarPlantillaExcel(res, headers, nombreArchivo) {
    const worksheet = xlsx.utils.aoa_to_sheet([headers]);
    const workbook = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(workbook, worksheet, 'Plantilla');

    const excelBuffer = xlsx.write(workbook, { type: 'buffer', bookType: 'xlsx' });

    res.setHeader('Content-Disposition', `attachment; filename="${nombreArchivo}.xlsx"`);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.send(excelBuffer);
}

async function descargarPlantillaProductos(req, res, next) {
    try {
        const headers = ['nombre', 'zona', 'precio', 'imagen', 'categoria_id'];
        enviarPlantillaExcel(res, headers, 'Plantilla_Importacion_Productos');
    } catch (error) {
        next(error);
    }
}

async function descargarPlantillaJuegos(req, res, next) {
    try {
        const headers = [
            'nombre',
            'tamano',
            'jugadores_min',
            'jugadores_max',
            'tiempo_partida',
            'enlace',
            'imagen',
            'categoria_id'
        ];
        enviarPlantillaExcel(res, headers, 'Plantilla_Importacion_Juegos');
    } catch (error) {
        next(error);
    }
}

module.exports = {
    importarProductos,
    importarJuegos,
    descargarPlantillaProductos,
    descargarPlantillaJuegos
};
