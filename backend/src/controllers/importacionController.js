const xlsx = require('xlsx');
const { bloquearNombres, validarDuplicado } = require('../services/productoService');
const { Producto, Juego, Categoria, sequelize } = require('../models');
const httpCodes = require('../utils/httpCodes');
const { ZONAS_PRODUCTO, normalizarZona } = require('../config/zonasProducto');
const { buscarPorNombre: buscarTamanoPorNombre } = require('../services/tamanoJuegoService');

// Un juego solo lleva categorías de juegos y un producto solo de productos (#216), también al importar
function exigirTipo(categoria, tipo, filaReal) {
    if (categoria.tipo === tipo) return;
    const deQue = { JUEGO: 'de juegos', PRODUCTO: 'de productos' };
    throw new Error(
        `La categoría con ID ${categoria.id} ("${categoria.nombre}") es ${deQue[categoria.tipo]}; ` +
            `use una ${deQue[tipo]} (Fila ${filaReal}).`
    );
}

async function importarProductos(req, res, next) {
    const t = await sequelize.transaction();
    try {
        if (!req.file) throw new Error('No se subió ningún archivo Excel.');

        const workbook = xlsx.read(req.file.buffer, { type: 'buffer' });
        const sheetName = workbook.SheetNames[0];
        const rows = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName]);

        // Todos los nombres de la planilla se bloquean al empezar (#273): un alta o una importación
        // simultánea con el mismo nombre y zona espera a que esta termine
        await bloquearNombres(
            rows.filter((row) => row.nombre),
            t
        );

        for (const [index, row] of rows.entries()) {
            const filaReal = index + 2; // +1 del encabezado, +1 porque el array empieza en 0
            const { nombre, zona, precio, imagen, categoria_id } = row;

            if (!nombre || !categoria_id) {
                throw new Error(`Faltan datos obligatorios (nombre o categoria_id) en la fila ${filaReal}.`);
            }

            // La zona es una lista cerrada (#32): antes se importaba cualquier texto y el producto
            // no aparecía en el POS
            if (!ZONAS_PRODUCTO.includes(normalizarZona(zona))) {
                throw new Error(
                    `La zona "${zona ?? ''}" de la fila ${filaReal} no es válida: use ${ZONAS_PRODUCTO.join(' o ')}.`
                );
            }

            // Verificar si la categoría existe
            const categoria = await Categoria.findByPk(categoria_id, { transaction: t });
            if (!categoria) {
                throw new Error(`La categoría con ID ${categoria_id} no existe (Fila ${filaReal}).`);
            }
            exigirTipo(categoria, 'PRODUCTO', filaReal);

            await validarDuplicado({ nombre, zona }, [categoria.id], t, filaReal);
            const nuevoProducto = await Producto.create({ nombre, zona, precio, imagen }, { transaction: t });

            // Vincular en la tabla intermedia ProductoCategoria
            await nuevoProducto.addCategoria(categoria_id, { transaction: t });
        }

        await t.commit();
        res.status(httpCodes.OK.code).json({ message: 'Productos importados con éxito.' });
    } catch (error) {
        await t.rollback();
        error.status = httpCodes.BAD_REQUEST.code;
        next(error);
    }
}

async function importarJuegos(req, res, next) {
    const t = await sequelize.transaction();
    try {
        if (!req.file) throw new Error('No se subió ningún archivo Excel.');

        const workbook = xlsx.read(req.file.buffer, { type: 'buffer' });
        const sheetName = workbook.SheetNames[0];
        const rows = xlsx.utils.sheet_to_json(workbook.Sheets[sheetName]);

        for (const [index, row] of rows.entries()) {
            const filaReal = index + 2;
            const { nombre, tamano, jugadores_min, jugadores_max, tiempo_partida, enlace, imagen, categoria_id } = row;

            // Desde #37 el precio sale del tamaño: una planilla vieja con la columna precio se rechaza
            // entera, para que nadie crea que se importaron sus precios
            if (Object.prototype.hasOwnProperty.call(row, 'precio')) {
                throw new Error(
                    `La planilla tiene la columna "precio" (fila ${filaReal}): el precio de un juego ahora sale de su tamaño. ` +
                        'Descargue la plantilla nueva y escriba en la columna "tamano" el nombre del tamaño (por ejemplo "Mediano").'
                );
            }

            if (!nombre || !tamano || !jugadores_min || !jugadores_max || !categoria_id) {
                throw new Error(
                    `Faltan datos obligatorios en la fila ${filaReal}. Revisa nombre, tamano, min/max jugadores y categoria_id.`
                );
            }

            // D2 (decisión de Marcelo, 08/12/2026): el tamaño va por su NOMBRE, sin distinguir mayúsculas
            const tamanoJuego = await buscarTamanoPorNombre(tamano, t);
            if (!tamanoJuego) {
                throw new Error(`El tamaño "${tamano}" de la fila ${filaReal} no existe.`);
            }
            if (!tamanoJuego.activo) {
                throw new Error(`El tamaño "${tamanoJuego.nombre}" de la fila ${filaReal} está desactivado.`);
            }

            const categoria = await Categoria.findByPk(categoria_id, { transaction: t });
            if (!categoria) {
                throw new Error(`La categoría con ID ${categoria_id} no existe (Fila ${filaReal}).`);
            }
            exigirTipo(categoria, 'JUEGO', filaReal);

            const nuevoJuego = await Juego.create(
                {
                    nombre,
                    tamano_id: tamanoJuego.id,
                    jugadores_min,
                    jugadores_max,
                    tiempo_partida,
                    enlace,
                    imagen
                },
                { transaction: t }
            );

            await nuevoJuego.addCategoria(categoria_id, { transaction: t });
        }

        await t.commit();
        res.status(httpCodes.OK.code).json({ message: 'Juegos importados con éxito.' });
    } catch (error) {
        await t.rollback();
        res.status(httpCodes.BAD_REQUEST.code).json({ message: error.message });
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
