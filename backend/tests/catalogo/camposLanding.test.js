'use strict';

// #216 (plan de #213, ADR-013): campos del catálogo para la landing de Alex y tipo de categoría.
// Juego: descripción, dificultad, edad mínima y tiempo mínimo (RF-37). Producto: descripción (RF-68).
// Categoría: tipo JUEGO o PRODUCTO; un juego solo lleva categorías de juegos y un producto solo de
// productos, también al importar por Excel.
const xlsx = require('xlsx');
const { comoRol, anonimo } = require('../soporte/api');
const { tamano } = require('../soporte/datos');
const { Juego, Producto, Categoria } = require('../../src/models');

let admin;
let chico;
let genero; // categoría de juegos
let menu; // categoría de productos

beforeAll(async () => {
    admin = await comoRol('ADMIN');
    chico = await tamano('Chico');
    genero = (await admin.post('/categorias').send({ nombre: 'Cooperativo', tipo: 'JUEGO' })).body;
    menu = (await admin.post('/categorias').send({ nombre: 'Pizzas', tipo: 'PRODUCTO' })).body;
});

const texto = (n) => 'x'.repeat(n);
const juegoValido = (datos = {}) => ({
    nombre: 'Pandemic',
    tamano_id: chico.id,
    jugadores_min: 2,
    jugadores_max: 4,
    tiempo_partida: 45,
    ...datos
});
const productoValido = (datos = {}) => ({ nombre: 'Draco clásica', precio: 50, zona: 'COCINA', ...datos });
const nombresDe = (entidad) => (entidad.Categoria ?? []).map((c) => c.nombre).sort();

describe('Juego: campos nuevos', () => {
    test('se crean y se devuelven, también al listar sin sesión', async () => {
        const res = await admin.post('/juegos').send(
            juegoValido({
                nombre: 'Brass',
                descripcion: 'Construye canales y ferrocarriles en la Inglaterra industrial.',
                dificultad: 'DIFICIL',
                edad_minima: 14,
                tiempo_partida_min: 60,
                tiempo_partida: 120
            })
        );
        expect(res.status).toBe(201);
        expect(res.body).toMatchObject({
            descripcion: 'Construye canales y ferrocarriles en la Inglaterra industrial.',
            dificultad: 'DIFICIL',
            edad_minima: 14,
            tiempo_partida_min: 60,
            tiempo_partida: 120
        });

        const listado = (await anonimo.get('/juegos')).body.find((j) => j.id === res.body.id);
        expect(listado).toMatchObject({ dificultad: 'DIFICIL', edad_minima: 14, tiempo_partida_min: 60 });
    });

    test('son opcionales: un juego sin ellos queda con null (dificultad null = por confirmar)', async () => {
        const res = await admin.post('/juegos').send(juegoValido({ nombre: 'Sin datos de la landing' }));
        expect(res.status).toBe(201);
        expect(res.body).toMatchObject({
            descripcion: null,
            dificultad: null,
            edad_minima: null,
            tiempo_partida_min: null
        });
    });

    test('la dificultad se guarda normalizada: "Medio-difícil" de la landing pasa a MEDIO_DIFICIL', async () => {
        const res = await admin.post('/juegos').send(juegoValido({ nombre: 'Azul', dificultad: 'Medio-difícil' }));
        expect(res.status).toBe(201);
        expect(res.body.dificultad).toBe('MEDIO_DIFICIL');
    });

    test('PUT edita los campos nuevos, y un texto vacío los deja en null', async () => {
        const creado = (
            await admin
                .post('/juegos')
                .send(juegoValido({ nombre: 'Dixit', dificultad: 'FACIL', descripcion: 'Cartas ilustradas.' }))
        ).body;

        const editado = await admin
            .put(`/juegos/${creado.id}`)
            .send({ dificultad: 'MEDIO', edad_minima: 8, tiempo_partida_min: 30 });
        expect(editado.status).toBe(200);
        expect(editado.body).toMatchObject({ dificultad: 'MEDIO', edad_minima: 8, tiempo_partida_min: 30 });
        expect(editado.body.descripcion).toBe('Cartas ilustradas.'); // lo que no llega no se toca

        const vaciado = await admin.put(`/juegos/${creado.id}`).send({ dificultad: '', descripcion: '  ' });
        expect(vaciado.status).toBe(200);
        expect(vaciado.body).toMatchObject({ dificultad: null, descripcion: null });
    });

    test.each([
        ['una dificultad fuera de la lista', { dificultad: 'Intermedio' }, /dificultad tiene que ser/],
        ['una edad mínima de 100', { edad_minima: 100 }, /edad mínima va de 0 a 99/],
        ['una edad mínima negativa', { edad_minima: -1 }, /edad mínima va de 0 a 99/],
        ['una edad mínima como en el Excel ("8+")', { edad_minima: '8+' }, /edad mínima tiene que ser un número/],
        ['un tiempo mínimo de 0', { tiempo_partida_min: 0 }, /al menos 1 minuto/],
        ['un tiempo mínimo mayor que el máximo', { tiempo_partida_min: 50, tiempo_partida: 45 }, /no puede ser mayor/],
        ['una descripción de 1001 caracteres', { descripcion: texto(1001) }, /descripción.*1000/]
    ])('crear con %s responde 400 con un mensaje y no crea el juego', async (_caso, datos, mensaje) => {
        const nombre = `Inválido ${JSON.stringify(datos).slice(0, 60)}`;
        const res = await admin.post('/juegos').send(juegoValido({ nombre, ...datos }));
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(mensaje);
        expect(await Juego.count({ where: { nombre }, paranoid: false })).toBe(0);
    });

    test('una descripción de 1000 caracteres se acepta', async () => {
        const res = await admin.post('/juegos').send(juegoValido({ nombre: 'Largo justo', descripcion: texto(1000) }));
        expect(res.status).toBe(201);
    });

    test('bajar el tiempo máximo por debajo del mínimo responde 400 (no 500 por el CHECK)', async () => {
        const creado = (
            await admin
                .post('/juegos')
                .send(juegoValido({ nombre: 'Terraforming', tiempo_partida_min: 90, tiempo_partida: 120 }))
        ).body;
        const res = await admin.put(`/juegos/${creado.id}`).send({ tiempo_partida: 60 });
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/no puede ser mayor/);
        expect((await Juego.findByPk(creado.id)).tiempo_partida).toBe(120);
    });
});

describe('Producto: descripción', () => {
    test('se crea, se edita y se devuelve', async () => {
        const creado = await admin
            .post('/productos')
            .send(productoValido({ descripcion: 'Salsa de tomate, mozzarella y orégano.' }));
        expect(creado.status).toBe(201);
        expect(creado.body.descripcion).toBe('Salsa de tomate, mozzarella y orégano.');

        const editado = await admin.put(`/productos/${creado.body.id}`).send({ descripcion: 'Con albahaca.' });
        expect(editado.status).toBe(200);
        expect(editado.body.descripcion).toBe('Con albahaca.');
    });

    test('es opcional', async () => {
        const res = await admin.post('/productos').send(productoValido({ nombre: 'Sin descripción' }));
        expect(res.status).toBe(201);
        expect(res.body.descripcion).toBeNull();
    });

    test('más de 1000 caracteres responde 400', async () => {
        const res = await admin.post('/productos').send(productoValido({ nombre: 'Largo', descripcion: texto(1001) }));
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/descripción.*1000/);
    });
});

describe('Categoría: tipo', () => {
    test('se crea con tipo JUEGO o PRODUCTO, sin importar mayúsculas', async () => {
        const res = await admin.post('/categorias').send({ nombre: 'Familiar', tipo: 'juego' });
        expect(res.status).toBe(201);
        expect(res.body.tipo).toBe('JUEGO');
    });

    test('sin tipo crea una de productos (el panel todavía no lo manda, #220)', async () => {
        const res = await admin.post('/categorias').send({ nombre: 'Postres' });
        expect(res.status).toBe(201);
        expect(res.body.tipo).toBe('PRODUCTO');
    });

    test('un tipo fuera de la lista responde 400', async () => {
        const res = await admin.post('/categorias').send({ nombre: 'Rara', tipo: 'GENERO' });
        expect(res.status).toBe(400);
        expect(res.body.message).toMatch(/tipo tiene que ser JUEGO o PRODUCTO/);
        expect(await Categoria.count({ where: { nombre: 'Rara' }, paranoid: false })).toBe(0);
    });

    test('GET ?tipo= filtra; sin parámetro devuelve todas; un tipo inválido responde 400', async () => {
        const nombres = async (query) => (await anonimo.get(`/categorias${query}`)).body.map((c) => c.nombre);

        const deJuegos = await nombres('?tipo=JUEGO');
        expect(deJuegos).toEqual(expect.arrayContaining(['Estrategia', 'Party Games', 'Cooperativo']));
        expect(deJuegos).not.toContain('Pizzas');

        const deProductos = await nombres('?tipo=PRODUCTO');
        expect(deProductos).toEqual(expect.arrayContaining(['Cafetería', 'Comida', 'Pizzas']));
        expect(deProductos).not.toContain('Cooperativo');

        const todas = (await anonimo.get('/categorias')).body;
        expect(todas.map((c) => c.nombre)).toEqual(expect.arrayContaining(['Estrategia', 'Pizzas']));
        expect(todas.every((c) => ['JUEGO', 'PRODUCTO'].includes(c.tipo))).toBe(true);

        expect((await anonimo.get('/categorias?tipo=otro')).status).toBe(400);
    });

    test('las categorías de un juego o producto traen su tipo', async () => {
        const res = await admin.post('/juegos').send(juegoValido({ nombre: 'Hanabi', categorias: [genero.id] }));
        expect(res.status).toBe(201);
        expect(res.body.Categoria).toEqual([{ id: genero.id, nombre: 'Cooperativo', tipo: 'JUEGO' }]);
    });
});

describe('Un juego solo lleva categorías de juegos y un producto solo de productos', () => {
    test('crear un juego con una categoría de productos responde 400 y no lo crea', async () => {
        const res = await admin
            .post('/juegos')
            .send(juegoValido({ nombre: 'Juego con pizza', categorias: [genero.id, menu.id] }));
        expect(res.status).toBe(400);
        expect(res.body.message).toBe(
            'La categoría "Pizzas" es de productos: un juego solo puede tener categorías de juegos.'
        );
        expect(await Juego.count({ where: { nombre: 'Juego con pizza' }, paranoid: false })).toBe(0);
    });

    test('editar un juego con una categoría de productos responde 400 y no cambia nada', async () => {
        const creado = (await admin.post('/juegos').send(juegoValido({ nombre: 'The Crew', categorias: [genero.id] })))
            .body;
        const res = await admin.put(`/juegos/${creado.id}`).send({ nombre: 'Cambiado', categorias: [menu.id] });
        expect(res.status).toBe(400);
        const guardado = (await admin.get(`/juegos/${creado.id}`)).body;
        expect(guardado.nombre).toBe('The Crew');
        expect(nombresDe(guardado)).toEqual(['Cooperativo']);
    });

    test('crear o editar un producto con una categoría de juegos responde 400', async () => {
        const res = await admin
            .post('/productos')
            .send(productoValido({ nombre: 'Pizza cooperativa', categorias: [genero.id] }));
        expect(res.status).toBe(400);
        expect(res.body.message).toBe(
            'La categoría "Cooperativo" es de juegos: un producto solo puede tener categorías de productos.'
        );
        expect(await Producto.count({ where: { nombre: 'Pizza cooperativa' }, paranoid: false })).toBe(0);

        const creado = (await admin.post('/productos').send(productoValido({ nombre: 'Muzza', categorias: [menu.id] })))
            .body;
        const editado = await admin.put(`/productos/${creado.id}`).send({ categorias: [genero.id] });
        expect(editado.status).toBe(400);
        expect(nombresDe((await admin.get(`/productos/${creado.id}`)).body)).toEqual(['Pizzas']);
    });

    test('una categoría que no existe sigue respondiendo "no existe"', async () => {
        const res = await admin.post('/juegos').send(juegoValido({ nombre: 'Huérfano', categorias: [999999] }));
        expect(res.status).toBe(400);
        expect(res.body.message).toBe('Alguna de las categorías no existe.');
    });
});

describe('Importación por Excel: el tipo de la categoría', () => {
    const excel = (filas) => {
        const libro = xlsx.utils.book_new();
        xlsx.utils.book_append_sheet(libro, xlsx.utils.json_to_sheet(filas), 'Hoja');
        return xlsx.write(libro, { type: 'buffer', bookType: 'xlsx' });
    };
    const importar = (que, filas) =>
        admin.post(`/importacion/${que}`).attach('archivoExcel', excel(filas), `${que}.xlsx`);

    test('un juego con una categoría de productos responde 400 con la fila y no importa nada', async () => {
        const fila = (nombre, categoria_id) => ({
            nombre,
            tamano: 'Chico',
            jugadores_min: 2,
            jugadores_max: 4,
            tiempo_partida: 30,
            categoria_id
        });
        const res = await importar('juegos', [fila('Importado bien', genero.id), fila('Importado mal', menu.id)]);
        expect(res.status).toBe(400);
        expect(res.body.message).toBe(
            `La categoría con ID ${menu.id} ("Pizzas") es de productos; use una de juegos (Fila 3).`
        );
        expect(await Juego.count({ where: { nombre: ['Importado bien', 'Importado mal'] }, paranoid: false })).toBe(0);

        expect((await importar('juegos', [fila('Importado bien', genero.id)])).status).toBe(200);
    });

    test('un producto con una categoría de juegos responde 400 con la fila', async () => {
        const res = await importar('productos', [
            { nombre: 'Importada', zona: 'COCINA', precio: 40, categoria_id: genero.id }
        ]);
        expect(res.status).toBe(400);
        expect(res.body.message).toBe(
            `La categoría con ID ${genero.id} ("Cooperativo") es de juegos; use una de productos (Fila 2).`
        );
        expect(await Producto.count({ where: { nombre: 'Importada' }, paranoid: false })).toBe(0);
    });
});
