'use strict';

// #217 (D6 de #213): catálogo inicial con los juegos y el menú de la landing de Alex. La conversión
// (scripts/convertirCatalogoLanding.js) sale de los Excel de landing/public/ y la carga
// (npm run catalogo:cargar → scripts/cargarCatalogo.js) es idempotente: agrega lo que falta por nombre,
// sin mayúsculas ni tildes, y nunca pisa lo que el admin cambió.
const fs = require('fs');
const path = require('path');
const request = require('supertest');
const { comoRol, app } = require('../soporte/api');
const { mesaLibre } = require('../soporte/datos');
const { cargarCatalogo, leerCatalogoInicial, CARPETA_DATOS } = require('../../scripts/cargarCatalogo');
const { convertir, RUTAS } = require('../../scripts/convertirCatalogoLanding');
const modelos = require('../../src/models');

const { Juego, Producto, Categoria, sequelize } = modelos;
const catalogo = leerCatalogoInicial();

let admin;
let mesero;

beforeAll(async () => {
    admin = await comoRol('ADMIN');
    mesero = await comoRol('MESERO');
});

const contar = async (tabla) =>
    Number((await sequelize.query(`SELECT count(*) AS n FROM ${tabla}`, { plain: true })).n);

// Lo que no es catálogo: el comando no debe crear ni tocar nada de esto
const TABLAS_AJENAS = ['empleado', 'mesa', 'piso', 'tamano_juego', 'configuracion', 'descuento_atraso', 'cliente'];
const contarAjenas = async () =>
    Object.fromEntries(await Promise.all(TABLAS_AJENAS.map(async (t) => [t, await contar(t)])));

const vaciarCatalogo = () =>
    sequelize.query(
        'TRUNCATE juego, producto, categoria, juego_categoria, producto_categoria RESTART IDENTITY CASCADE'
    );

describe('Conversión de los Excel de la landing', () => {
    test('los JSON del repo son exactamente lo que sale del script (nadie los editó a mano)', () => {
        const { juegos, productos } = convertir();
        expect(catalogo.juegos).toEqual(juegos);
        expect(catalogo.productos).toEqual(productos);
        expect(fs.existsSync(path.join(CARPETA_DATOS, 'LIMPIEZA.md'))).toBe(true);
    });

    test('250 juegos y 29 productos, con géneros limpios y precios numéricos', () => {
        expect(catalogo.juegos).toHaveLength(250);
        expect(catalogo.productos).toHaveLength(29);
        const generos = new Set(catalogo.juegos.flatMap((j) => j.categorias));
        expect(generos.size).toBeLessThan(100); // de 146 escritos a mano
        expect(generos).toContain('Negociación');
        for (const malEscrito of ['egociación', 'Negocioasion', 'fantacia', 'caombate', 'muy parecido al uno']) {
            expect([...generos].map((g) => g.toLowerCase())).not.toContain(malEscrito.toLowerCase());
        }
        for (const p of catalogo.productos) expect(typeof p.precio).toBe('number');
        expect(catalogo.productos.map((p) => p.nombre)).toEqual(
            expect.arrayContaining(['Draco clásica (entera)', 'Draco clásica (media)', 'Manantial Escarlata'])
        );
    });

    test('cada foto existe con ese nombre exacto (Linux distingue mayúsculas)', () => {
        const fotos = new Set(fs.readdirSync(RUTAS.fotos));
        const conFoto = catalogo.juegos.filter((j) => j.imagen);
        expect(conFoto.length).toBe(249); // "zombies!!!" no tiene foto en el Excel
        for (const { imagen } of conFoto) {
            expect(imagen.startsWith('/juegos/')).toBe(true);
            expect(fotos.has(imagen.slice('/juegos/'.length))).toBe(true);
        }
    });

    test('mandan los números cuando el texto del tiempo no coincide', () => {
        const brass = catalogo.juegos.find((j) => j.nombre === 'Brass: Birmingham');
        expect(brass).toMatchObject({ tiempo_partida_min: 60, tiempo_partida: 120 }); // el texto decía 60 - 160
    });
});

describe('Carga sobre una base que ya tiene juegos y productos (la del seed)', () => {
    test('no duplica un nombre que ya existe con otras mayúsculas y no lo modifica', async () => {
        const antes = await Juego.findOne({ where: { nombre: 'Exploding Kittens' }, rejectOnEmpty: true });
        const resumen = await cargarCatalogo(catalogo, modelos);

        // El Excel tiene "exploding kittens": es el mismo juego del seed
        expect(resumen.juegos).toEqual({ agregados: 249, yaEstaban: 1 });
        expect(resumen.productos).toEqual({ agregados: 29, yaEstaban: 0 });
        const kittens = await Juego.findAll({
            where: sequelize.where(sequelize.fn('lower', sequelize.col('nombre')), 'exploding kittens')
        });
        expect(kittens).toHaveLength(1);
        expect(kittens[0].toJSON()).toEqual(antes.toJSON());
        // Lo del seed sigue igual (las pruebas dependen de él)
        expect(await Juego.count({ where: { nombre: 'Catan' } })).toBe(1);
        expect(await Producto.count({ where: { nombre: 'Cappuccino' } })).toBe(1);
    });
});

describe('Carga en una base sin catálogo', () => {
    let ajenasAntes;
    let resumen;

    beforeAll(async () => {
        await vaciarCatalogo();
        ajenasAntes = await contarAjenas();
        resumen = await cargarCatalogo(catalogo, modelos);
    });

    test('deja los 250 juegos y los 29 productos, con sus categorías y descripciones', async () => {
        expect(resumen.juegos).toEqual({ agregados: 250, yaEstaban: 0 });
        expect(resumen.productos).toEqual({ agregados: 29, yaEstaban: 0 });
        expect(await Juego.count()).toBe(250);
        expect(await Producto.count()).toBe(29);

        const generos = new Set(catalogo.juegos.flatMap((j) => j.categorias));
        expect(await Categoria.count({ where: { tipo: 'JUEGO' } })).toBe(generos.size);
        expect(await Categoria.count({ where: { tipo: 'PRODUCTO' } })).toBe(5);
        expect(resumen.categorias.agregadas).toBe(generos.size + 5);

        const arkNova = await Juego.findOne({
            where: { nombre: 'ark nova' },
            include: [Categoria],
            rejectOnEmpty: true
        });
        expect(arkNova).toMatchObject({
            imagen: '/juegos/ark nova.jpg',
            jugadores_min: 2,
            jugadores_max: 4,
            tiempo_partida_min: 90,
            tiempo_partida: 160,
            dificultad: 'MEDIO_DIFICIL',
            edad_minima: 14,
            tamano_id: null,
            activado: true
        });
        expect(arkNova.descripcion).toMatch(/^Planifique y construya un zoológico/);
        expect(arkNova.Categoria.map((c) => [c.nombre, c.tipo]).sort()).toEqual([
            ['Animales', 'JUEGO'],
            ['Economía', 'JUEGO'],
            ['Medio ambiente', 'JUEGO']
        ]);

        const draco = await Producto.findOne({
            where: { nombre: 'Draco clásica (entera)' },
            include: [Categoria],
            rejectOnEmpty: true
        });
        expect(draco).toMatchObject({
            zona: 'COCINA',
            precio: '50.00',
            descripcion: 'Masa artesanal, salsa, queso, jamon.'
        });
        expect(draco.Categoria.map((c) => [c.nombre, c.tipo])).toEqual([['Pizzas', 'PRODUCTO']]);
        const cafe = await Producto.findOne({
            where: { nombre: 'Fuego Negro' },
            include: [Categoria],
            rejectOnEmpty: true
        });
        expect(cafe.zona).toBe('CAFETERIA');
        expect(cafe.Categoria[0].nombre).toBe('Cafés');
    });

    test('todos los juegos quedan sin tamaño (P-36: lo asigna el admin)', async () => {
        expect(await Juego.count({ where: { tamano_id: null } })).toBe(250);
    });

    test('no crea usuarios, mesas, pisos, tamaños, configuración ni clientes', async () => {
        expect(await contarAjenas()).toEqual(ajenasAntes);
    });

    test('correrlo otra vez no duplica nada ni pisa lo que el admin cambió', async () => {
        const draco = await Producto.findOne({ where: { nombre: 'Draco clásica (entera)' }, rejectOnEmpty: true });
        const res = await admin.put(`/productos/${draco.id}`).send({ precio: 55 });
        expect(res.status).toBe(200);
        const root = await Juego.findOne({ where: { nombre: 'root' }, rejectOnEmpty: true });
        await root.update({ descripcion: 'Descripción escrita por el admin', dificultad: 'DIFICIL' });

        const otraVez = await cargarCatalogo(catalogo, modelos);

        expect(otraVez.juegos).toEqual({ agregados: 0, yaEstaban: 250 });
        expect(otraVez.productos).toEqual({ agregados: 0, yaEstaban: 29 });
        expect(otraVez.categorias.agregadas).toBe(0);
        expect(await Juego.count()).toBe(250);
        expect(await Producto.count()).toBe(29);
        expect((await draco.reload()).precio).toBe('55.00');
        expect(await root.reload()).toMatchObject({
            descripcion: 'Descripción escrita por el admin',
            dificultad: 'DIFICIL'
        });
    });

    test('un nombre renombrado por el admin no se pisa (y el original vuelve a agregarse: límite documentado)', async () => {
        const tiamat = await Producto.findOne({ where: { nombre: 'Tiamat (media)' }, rejectOnEmpty: true });
        await tiamat.update({ nombre: 'Tiamat chica' });

        const otraVez = await cargarCatalogo(catalogo, modelos);

        expect((await tiamat.reload()).nombre).toBe('Tiamat chica');
        expect(otraVez.productos).toEqual({ agregados: 1, yaEstaban: 28 });
        expect(await Producto.count({ where: { nombre: 'Tiamat (media)' } })).toBe(1);
    });

    test('un juego cargado sin tamaño no se presta: 409 JUEGO_SIN_TAMANO', async () => {
        const juego = await Juego.findOne({ where: { nombre: 'ark nova' }, rejectOnEmpty: true });
        const abierta = await mesero.post('/ordenes').send({ mesa_id: (await mesaLibre()).id });
        expect(abierta.status).toBe(201);
        const res = await mesero
            .post('/ordenes-juegos')
            .send({ orden_id: abierta.body.orden.id, juego_id: juego.id, cantidad: 1 });
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('JUEGO_SIN_TAMANO');
    });

    test('Express sirve las fotos en /juegos/ con la ruta que guarda la base', async () => {
        for (const nombre of ['ark nova', 'MONOPOLY', '7 wonders “arquitectos”']) {
            const juego = await Juego.findOne({ where: { nombre }, rejectOnEmpty: true });
            const res = await request(app).get(encodeURI(juego.imagen));
            expect(res.status).toBe(200);
            expect(res.headers['content-type']).toMatch(/^image\//);
        }
        expect((await request(app).get('/juegos/no-existe.jpg')).status).toBe(404);
    });
});

describe('Si algo falla a mitad, la base queda como estaba', () => {
    test('un juego inválido al final deshace los juegos, categorías y productos de esa corrida', async () => {
        const juegosAntes = await Juego.count();
        const categoriasAntes = await Categoria.count();
        const productosAntes = await Producto.count();
        const roto = {
            juegos: [
                {
                    nombre: 'Juego bueno',
                    jugadores_min: 2,
                    jugadores_max: 4,
                    tiempo_partida: 30,
                    categorias: ['Género nuevo']
                },
                { nombre: 'Juego roto', jugadores_min: 4, jugadores_max: 2, tiempo_partida: 30, categorias: [] }
            ],
            productos: []
        };

        await expect(cargarCatalogo(roto, modelos)).rejects.toThrow(/Jugadores max/);

        expect(await Juego.count()).toBe(juegosAntes);
        expect(await Categoria.count()).toBe(categoriasAntes);
        expect(await Producto.count()).toBe(productosAntes);
        expect(await Juego.count({ where: { nombre: 'Juego bueno' } })).toBe(0);
    });

    test('un producto inválido deshace también los juegos que ya había agregado', async () => {
        const juegosAntes = await Juego.count();
        const roto = {
            juegos: [
                { nombre: 'Otro juego bueno', jugadores_min: 2, jugadores_max: 4, tiempo_partida: 30, categorias: [] }
            ],
            productos: [{ nombre: 'Producto sin zona válida', categoria: 'Pizzas', zona: 'BARRA', precio: 10 }]
        };

        await expect(cargarCatalogo(roto, modelos)).rejects.toThrow(/zona/);

        expect(await Juego.count()).toBe(juegosAntes);
    });
});

describe('Dos cargas a la vez', () => {
    test('no duplican: la segunda espera a la primera y ve lo que agregó', async () => {
        const pequeno = {
            juegos: [
                {
                    nombre: 'Juego concurrente',
                    jugadores_min: 1,
                    jugadores_max: 2,
                    tiempo_partida: 10,
                    categorias: ['Concurrencia']
                }
            ],
            productos: [{ nombre: 'Producto concurrente', categoria: 'Concurrencia', zona: 'COCINA', precio: 5 }]
        };

        const [a, b] = await Promise.all([cargarCatalogo(pequeno, modelos), cargarCatalogo(pequeno, modelos)]);

        expect(a.juegos.agregados + b.juegos.agregados).toBe(1);
        expect(a.productos.agregados + b.productos.agregados).toBe(1);
        expect(await Juego.count({ where: { nombre: 'Juego concurrente' } })).toBe(1);
        expect(await Producto.count({ where: { nombre: 'Producto concurrente' } })).toBe(1);
        // Una categoría por tipo: la de juegos y la de productos se llaman igual pero no se mezclan
        expect((await Categoria.findAll({ where: { nombre: 'Concurrencia' } })).map((c) => c.tipo).sort()).toEqual([
            'JUEGO',
            'PRODUCTO'
        ]);
    });
});
