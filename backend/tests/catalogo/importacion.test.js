'use strict';

const xlsx = require('xlsx');
const { comoRol } = require('../soporte/api');
const { tamanoConPrecio } = require('../soporte/datos');
const { Categoria, Producto, Juego } = require('../../src/models');

let admin;
const limite = 2 * 1024 * 1024;

beforeAll(async () => {
    admin = await comoRol('ADMIN');
});

function generarLibro(tipo = 'xlsx') {
    const libro = xlsx.utils.book_new();
    xlsx.utils.book_append_sheet(libro, xlsx.utils.aoa_to_sheet([['nombre']]), 'Hoja');
    return xlsx.write(libro, { type: 'buffer', bookType: tipo });
}

describe.each(['productos', 'juegos'])('Importación de %s (#57)', (tipo) => {
    const ruta = '/importacion/' + tipo;
    const subir = () => admin.post(ruta);
    const archivo = generarLibro();

    test.each([
        ['sin archivo', () => subir().field('otro', 'texto'), 400, /archivoExcel/],
        ['campo equivocado', () => subir().attach('otro', archivo, 'a.xlsx'), 400, /archivoExcel/],
        [
            'dos archivos',
            () => subir().attach('archivoExcel', archivo, 'a.xlsx').attach('archivoExcel', archivo, 'b.xlsx'),
            400,
            /un solo archivo/
        ],
        ['supera el límite', () => subir().attach('archivoExcel', Buffer.alloc(limite + 1), 'a.xlsx'), 413, /2 MB/],
        ['extensión incorrecta', () => subir().attach('archivoExcel', archivo, 'a.xls'), 400, /\.xlsx/],
        ['texto renombrado', () => subir().attach('archivoExcel', Buffer.from('nombre'), 'a.xlsx'), 400, /\.xlsx/],
        ['otro formato ZIP', () => subir().attach('archivoExcel', generarLibro('ods'), 'a.xlsx'), 400, /\.xlsx/],
        ['libro truncado', () => subir().attach('archivoExcel', archivo.subarray(0, 100), 'a.xlsx'), 400, /\.xlsx/]
    ])('%s', async (_, peticion, estado, mensaje) => {
        const res = await peticion();
        expect(res.status).toBe(estado);
        expect(res.body.message).toMatch(mensaje);
    });

    test('con exactamente 2 MB se valida el contenido', async () => {
        const res = await subir().attach('archivoExcel', Buffer.alloc(limite), 'a.xlsx');
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/dañado/);
    });

    test('comprueba el permiso antes de validar el archivo', async () => {
        const mesero = await comoRol('MESERO');
        const res = await mesero.post(ruta).attach('otro', archivo, 'a.xls');
        expect(res.status).toBe(403);
    });

    test('descarga, completa e importa la plantilla vigente', async () => {
        const res = await admin
            .get('/importacion/plantillas/' + tipo)
            .buffer(true)
            .parse((r, fin) => {
                const partes = [];
                r.on('data', (d) => partes.push(d));
                r.on('end', () => fin(null, Buffer.concat(partes)));
            });
        expect(res.status).toBe(200);
        const libro = xlsx.read(res.body, { type: 'buffer' });
        const producto = tipo === 'productos';
        const nombre = 'Prueba ' + tipo;
        const categoria = await Categoria.create({ nombre, tipo: producto ? 'PRODUCTO' : 'JUEGO' });
        const fila = producto
            ? [nombre, 'COCINA', 12, null, categoria.id]
            : [nombre, (await tamanoConPrecio(15)).nombre, 2, 4, 30, null, null, categoria.id];
        xlsx.utils.sheet_add_aoa(libro.Sheets[libro.SheetNames[0]], [fila], { origin: 'A2' });
        const datos = xlsx.write(libro, { type: 'buffer', bookType: 'xlsx', compression: true });
        const carga = await subir().attach('archivoExcel', datos, 'plantilla.xlsx');
        expect(carga.status).toBe(200);
        expect(await (producto ? Producto : Juego).count({ where: { nombre } })).toBe(1);
    });
});

describe.each(['productos', 'juegos'])('Errores de importación de %s (#391)', (tipo) => {
    const producto = tipo === 'productos';
    const modelo = producto ? Producto : Juego;
    let base;

    beforeAll(async () => {
        const categoria = await Categoria.create({ nombre: 'Errores ' + tipo, tipo: producto ? 'PRODUCTO' : 'JUEGO' });
        base = {
            categoria_id: categoria.id,
            ...(producto
                ? { zona: 'COCINA', precio: 12 }
                : {
                      tamano: (await tamanoConPrecio(15)).nombre,
                      jugadores_min: 2,
                      jugadores_max: 4,
                      tiempo_partida: 30
                  })
        };
    });

    async function importar(cambios = {}) {
        const filas = [
            { ...base, nombre: 'Primera fila' },
            { ...base, nombre: 'Segunda fila', ...cambios }
        ];
        const libro = xlsx.utils.book_new();
        xlsx.utils.book_append_sheet(libro, xlsx.utils.json_to_sheet(filas), 'Hoja');
        const archivo = xlsx.write(libro, { type: 'buffer', bookType: 'xlsx' });
        return admin.post('/importacion/' + tipo).attach('archivoExcel', archivo, 'datos.xlsx');
    }

    test.each(['categoria_id', 'imagen'])(
        'dato inválido en %s devuelve 400 con la fila y revierte todo',
        async (campo) => {
            const res = await importar({ [campo]: campo === 'imagen' ? 'x'.repeat(256) : 'abc' });
            expect(await modelo.count({ where: { nombre: ['Primera fila', 'Segunda fila'] } })).toBe(0);
            expect(res.status).toBe(400);
            expect(res.body.message).toMatch(/fila 3/i);
        }
    );

    test('un fallo inesperado en la segunda inserción revierte todo y oculta el detalle', async () => {
        const crear = modelo.create.bind(modelo);
        const espia = jest
            .spyOn(modelo, 'create')
            .mockImplementationOnce(crear)
            .mockRejectedValueOnce(new Error('detalle privado'));
        try {
            const res = await importar();
            expect(espia).toHaveBeenCalledTimes(2);
            expect(await modelo.count({ where: { nombre: ['Primera fila', 'Segunda fila'] } })).toBe(0);
            expect(res.status).toBe(500);
            expect(res.body.message).toBe('Error interno del servidor.');
            expect(JSON.stringify(res.body)).not.toContain('detalle privado');
        } finally {
            espia.mockRestore();
        }
    });
});
