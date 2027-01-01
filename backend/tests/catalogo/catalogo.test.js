'use strict';

// Catálogo (categorías, productos, juegos) y espacio (pisos, mesas), más el alta de empleados.
// Casos F2, C1, C2, C3, T4, P1 y T16 del análisis, y el CRUD básico del ADMIN.
const { comoRol, anonimo } = require('../soporte/api');
const { repetirCarrera } = require('../soporte/carreras');
const { sequelize, Producto, Juego, JuegoCategoria, TamanoJuego } = require('../../src/models');

let admin;
let chico; // tamaño del seed, 10 Bs: el precio de un juego sale de su tamaño (#37)

beforeAll(async () => {
    admin = await comoRol('ADMIN');
    chico = await TamanoJuego.findOne({ where: { nombre: 'Chico' }, rejectOnEmpty: true });
});

// Sequelize no pluraliza "Categoria": la asociación llega como `Categoria` (un arreglo).
const nombresDe = (entidad) => (entidad.Categoria ?? []).map((c) => c.nombre).sort();

// Las de productos se crean sin tipo, como el panel hasta #220; las de juegos, con tipo JUEGO (#216)
async function categoria(nombre, tipo) {
    const res = await admin.post('/categorias').send({ nombre, tipo });
    expect(res.status).toBe(201);
    return res.body;
}

const juegoValido = (datos = {}) => ({
    nombre: 'Dixit',
    tamano_id: chico.id,
    jugadores_min: 3,
    jugadores_max: 6,
    tiempo_partida: 30,
    ...datos
});

describe('Precio cero y campos editables (#52)', () => {
    test('crea un producto con precio cero', async () => {
        const res = await admin.post('/productos').send({ nombre: 'Agua', zona: 'CAFETERIA', precio: 0 });
        expect(res.status).toBe(201);
        expect(res.body.precio).toBe('0.00');
    });

    test('crea un juego con el precio cero de su tamaño', async () => {
        const tamano = await TamanoJuego.create({ nombre: 'Gratis', precio: 0, color: '#112233' });
        const res = await admin.post('/juegos').send(juegoValido({ tamano_id: tamano.id }));
        expect(res.status).toBe(201);
        expect(res.body.precio).toBe('0.00');
    });

    test.each([
        ['productos', () => ({ nombre: 'Té', zona: 'CAFETERIA', precio: 5 })],
        ['juegos', () => juegoValido()]
    ])('editar %s ignora el borrado lógico y la disponibilidad', async (ruta, datos) => {
        const creado = await admin.post('/' + ruta).send(datos());
        expect(creado.status).toBe(201);
        const url = `/${ruta}/${creado.body.id}`;
        const res = await admin.put(url).send({ activado: false, estado: false, deletedAt: '2026-01-01' });
        expect(res.status).toBe(200);
        const guardado = await admin.get(url);
        expect(guardado.body.activado).toBe(false);
        if (ruta === 'productos') expect(guardado.body.estado).toBe(true);
    });
});

describe('Categorías', () => {
    test.each(['PRODUCTO', 'JUEGO'])('#56 renombra %s sin cambiar el tipo ni chocar consigo misma', async (tipo) => {
        const { id } = await categoria(`Original ${tipo}`, tipo);
        const nombre = `Nuevo ${tipo}`;
        const ruta = `/categorias/${id}`;
        const res = await admin.put(ruta).send({ nombre, tipo: tipo === 'JUEGO' ? 'PRODUCTO' : 'JUEGO' });
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ id, nombre, tipo });
        expect((await admin.put(ruta).send({ nombre })).status).toBe(200);
        expect((await admin.get('/categorias')).body).toContainEqual(expect.objectContaining({ id, nombre, tipo }));
    });

    test('#56 crear y editar rechazan nombres repetidos del mismo tipo sin distinguir mayúsculas ni espacios externos', async () => {
        await categoria('Especiales');
        const otra = await categoria('Ofertas');
        const datos = { nombre: ' ESPECIALES ' };
        const res = await admin.put(`/categorias/${otra.id}`).send(datos);
        expect(res.status).toBe(409);
        expect(res.body.message).toBe('Ya existe una categoría del mismo tipo con ese nombre.');
        expect((await admin.post('/categorias').send(datos)).status).toBe(409);
    });

    test('#274 la misma palabra puede ser categoría de juegos y de productos', async () => {
        const deProductos = await categoria('Clásicos');
        const deJuegos = await categoria(' CLÁSICOS ', 'JUEGO');
        expect(deJuegos).toMatchObject({ nombre: 'CLÁSICOS', tipo: 'JUEGO' });
        const otraDeJuegos = await categoria('Familiares', 'JUEGO');
        expect((await admin.put(`/categorias/${otraDeJuegos.id}`).send({ nombre: 'clásicos' })).status).toBe(409);
        // Renombrar a un nombre que solo existe en el otro tipo sí se puede
        const otraDeProductos = await categoria('Temporada');
        expect((await admin.put(`/categorias/${otraDeProductos.id}`).send({ nombre: 'Familiares' })).status).toBe(200);
        expect(deProductos.tipo).toBe('PRODUCTO');
    });

    test('#274 una categoría borrada no impide volver a usar su nombre', async () => {
        const vieja = await categoria('Temporada de verano');
        expect((await admin.delete(`/categorias/${vieja.id}`)).status).toBe(200);
        await categoria('Temporada de verano');
    });

    test('#56 #274 dos altas simultáneas del mismo nombre y tipo dejan una sola categoría', async () => {
        const rondas = 10;
        const crear = (nombre) => admin.post('/categorias').send({ nombre, tipo: 'JUEGO' });
        const estados = await repetirCarrera(rondas, (n) => [crear(`Simultánea ${n}`), crear(`simultánea ${n} `)]);
        expect(estados).toEqual(Array(rondas).fill([201, 409]));
        const [[{ filas }]] = await sequelize.query(
            'SELECT count(*)::int AS filas FROM categoria WHERE nombre ILIKE \'simultánea %\' AND "deletedAt" IS NULL'
        );
        expect(filas).toBe(rondas);
    });

    test('#56 #274 renombrar y crear el mismo nombre a la vez deja una sola categoría con ese nombre', async () => {
        const rondas = 10;
        const existentes = [];
        for (let n = 1; n <= rondas; n++) existentes.push(await categoria(`Por renombrar ${n}`));
        const estados = await repetirCarrera(rondas, (n) => [
            admin.put(`/categorias/${existentes[n - 1].id}`).send({ nombre: `Cruzada ${n}` }),
            admin.post('/categorias').send({ nombre: `Cruzada ${n}` })
        ]);
        for (const par of estados)
            expect([
                [200, 409],
                [201, 409]
            ]).toContainEqual(par);
        const [[{ filas }]] = await sequelize.query(
            'SELECT count(*)::int AS filas FROM categoria WHERE nombre LIKE \'Cruzada %\' AND "deletedAt" IS NULL'
        );
        expect(filas).toBe(rondas);
    });

    test('#56 exige nombre y categoría existente', async () => {
        const { id } = await categoria('Sin cambios');
        for (const nombre of [undefined, '', '   ', 42]) {
            expect((await admin.put(`/categorias/${id}`).send({ nombre })).status).toBe(400);
        }
        expect((await admin.put('/categorias/999999').send({ nombre: 'Ausente' })).status).toBe(404);
    });

    test('#56 solo el ADMIN puede editar', async () => {
        const cajero = await comoRol('CAJERO');
        expect((await cajero.put('/categorias/1').send({ nombre: 'Cambio' })).status).toBe(403);
    });

    test('el ADMIN crea, lista y elimina una categoría', async () => {
        const nueva = await categoria('Bebidas calientes');
        expect((await admin.get('/categorias')).body.map((c) => c.id)).toContain(nueva.id);
        expect((await admin.delete(`/categorias/${nueva.id}`)).status).toBe(200);
        expect((await admin.get('/categorias')).body.map((c) => c.id)).not.toContain(nueva.id);
    });

    test('sin nombre responde 400', async () => {
        expect((await admin.post('/categorias').send({})).status).toBe(400);
    });
});

describe('Productos', () => {
    test('el ADMIN crea un producto con categorías, lo edita sin tocarlas y lo elimina', async () => {
        const cat = await categoria('Postres');
        const creado = await admin
            .post('/productos')
            .send({ nombre: 'Brownie', precio: 12, zona: 'CAFETERIA', categorias: [cat.id] });
        expect(creado.status).toBe(201);
        expect(nombresDe(creado.body)).toEqual(['Postres']);

        const editado = await admin.put(`/productos/${creado.body.id}`).send({ precio: 14 });
        expect(editado.status).toBe(200);
        expect(Number(editado.body.precio)).toBe(14);
        expect(nombresDe(editado.body)).toEqual(['Postres']);

        expect((await admin.delete(`/productos/${creado.body.id}`)).status).toBe(200);
        expect((await admin.get(`/productos/${creado.body.id}`)).status).toBe(404);
    });

    test('sin nombre o sin precio responde 400', async () => {
        expect((await admin.post('/productos').send({ nombre: 'Sin precio' })).status).toBe(400);
    });

    test('C1 · editar un producto conservando su categoría responde 200 y la mantiene (#78)', async () => {
        const cat = await categoria('Salados');
        const creado = (
            await admin.post('/productos').send({ nombre: 'Empanada', precio: 8, zona: 'COCINA', categorias: [cat.id] })
        ).body;
        const res = await admin
            .put(`/productos/${creado.id}`)
            .send({ nombre: 'Empanada de queso', categorias: [cat.id] });
        expect(res.status).toBe(200); // antes 400: chocaba con la clave primaria de producto_categoria
        const guardado = (await admin.get(`/productos/${creado.id}`)).body;
        expect(nombresDe(guardado)).toEqual(['Salados']); // antes quedaba sin categorías
    });

    test('C1b · agregar, quitar y volver a asignar categorías deja exactamente las elegidas (#78)', async () => {
        const [a, b, c] = [await categoria('Cat A'), await categoria('Cat B'), await categoria('Cat C')];
        const creado = (
            await admin
                .post('/productos')
                .send({ nombre: 'Tostado', precio: 12, zona: 'COCINA', categorias: [a.id, b.id] })
        ).body;
        const editar = async (categorias) => {
            const res = await admin.put(`/productos/${creado.id}`).send({ categorias });
            expect(res.status).toBe(200);
            return nombresDe((await admin.get(`/productos/${creado.id}`)).body).sort();
        };
        expect(await editar([b.id, c.id])).toEqual(['Cat B', 'Cat C']); // quita A, conserva B, agrega C
        expect(await editar([])).toEqual([]); // quita todas
        expect(await editar([a.id])).toEqual(['Cat A']); // vuelve a asignar una que se había quitado
        expect(await editar([a.id, a.id])).toEqual(['Cat A']); // un id repetido no choca
        // sin "categorias" en el cuerpo no se tocan
        expect((await admin.put(`/productos/${creado.id}`).send({ precio: 13 })).status).toBe(200);
        expect(nombresDe((await admin.get(`/productos/${creado.id}`)).body)).toEqual(['Cat A']);
    });

    test('C1c · editar con una categoría que no existe responde 400 y no cambia nada (#78)', async () => {
        const cat = await categoria('Dulces');
        const creado = (
            await admin
                .post('/productos')
                .send({ nombre: 'Alfajor', precio: 6, zona: 'CAFETERIA', categorias: [cat.id] })
        ).body;
        const res = await admin
            .put(`/productos/${creado.id}`)
            .send({ nombre: 'Alfajor cambiado', categorias: [999999] });
        expect(res.status).toBe(400);
        const guardado = (await admin.get(`/productos/${creado.id}`)).body;
        expect(guardado.nombre).toBe('Alfajor'); // la transacción deshace también el cambio de nombre
        expect(nombresDe(guardado)).toEqual(['Dulces']);
    });

    test('C1d · crear con una categoría que no existe responde 400 y no crea el producto (#78)', async () => {
        const res = await admin
            .post('/productos')
            .send({ nombre: 'Producto huérfano', precio: 5, zona: 'COCINA', categorias: [999999] });
        expect(res.status).toBe(400);
        expect(await Producto.findOne({ where: { nombre: 'Producto huérfano' }, paranoid: false })).toBeNull();
    });

    test('P1 · una zona que no es COCINA ni CAFETERIA responde 400 (#32)', async () => {
        const res = await admin.post('/productos').send({ nombre: 'Limonada', precio: 10, zona: 'Barra' });
        expect(res.status).toBe(400); // antes 201 con cualquier texto
    });
});

describe('Juegos', () => {
    test('el ADMIN crea un juego sin categorías, lo edita y lo elimina', async () => {
        const creado = await admin.post('/juegos').send(juegoValido());
        expect(creado.status).toBe(201);
        const editado = await admin.put(`/juegos/${creado.body.id}`).send({ nombre: 'Dixit Odyssey' });
        expect(editado.status).toBe(200);
        expect(editado.body.nombre).toBe('Dixit Odyssey');
        expect((await admin.delete(`/juegos/${creado.body.id}`)).status).toBe(200);
    });

    test('T16 · solo el personal con catalogo.ver lee juegos y detalle', async () => {
        const juego = (await admin.post('/juegos').send(juegoValido({ nombre: 'Acceso 58' }))).body;
        for (const ruta of ['/juegos', `/juegos/${juego.id}`]) {
            expect((await anonimo.get(ruta)).status).toBe(401);
            for (const rol of ['COCINA', 'CAFETERIA', 'MESERO', 'CAJERO']) {
                const cliente = await comoRol(rol);
                expect((await cliente.get(ruta)).status).toBe(['COCINA', 'CAFETERIA'].includes(rol) ? 403 : 200);
            }
        }
    });

    test('crear, cambiar, conservar y borrar el enlace de reglas', async () => {
        const enlace = 'https://example.org/'.padEnd(255, 'a');
        const creado = await admin.post('/juegos').send(juegoValido({ nombre: 'Reglas 58', enlace }));
        expect(creado.body.enlace).toBe(enlace);
        const ruta = `/juegos/${creado.body.id}`;
        const nuevo = 'http://example.org/reglas';
        expect((await admin.put(ruta).send({ enlace: nuevo })).body.enlace).toBe(nuevo);
        expect((await admin.put(ruta).send({ jugadores_max: 8 })).body.enlace).toBe(nuevo);
        expect((await admin.put(ruta).send({ enlace: '   ' })).body.enlace).toBeNull();
    });

    test.each(['ftp://example.org', 'https://', 'https://example.org/'.padEnd(256, 'a'), 123])(
        'rechaza enlace inválido %s en alta y edición',
        async (enlace) => {
            const creado = await admin
                .post('/juegos')
                .send(juegoValido({ nombre: 'Editar enlace ' + String(enlace).length }));
            expect((await admin.put(`/juegos/${creado.body.id}`).send({ enlace })).status).toBe(400);
            expect((await admin.post('/juegos').send(juegoValido({ enlace }))).status).toBe(400);
        }
    );

    test('juego_categoria: quitar una categoría y volver a asignarla funciona (#78; el servicio de juegos es #24)', async () => {
        const cat = await categoria('Cooperativo', 'JUEGO');
        const j = (await admin.post('/juegos').send(juegoValido({ nombre: 'Pandemic' }))).body;
        await JuegoCategoria.create({ juego_id: j.id, categoria_id: cat.id });
        await JuegoCategoria.destroy({ where: { juego_id: j.id } });
        expect(await JuegoCategoria.count({ where: { juego_id: j.id } })).toBe(0); // borrado físico
        await expect(JuegoCategoria.create({ juego_id: j.id, categoria_id: cat.id })).resolves.toBeDefined();
    });

    test('F2 · crear un juego con categorías responde 201 y las guarda (#24)', async () => {
        const cat = await categoria('Estrategia avanzada', 'JUEGO');
        const res = await admin.post('/juegos').send(juegoValido({ nombre: 'Carcassonne', categorias: [cat.id] }));
        expect(res.status).toBe(201); // antes 500: juego.setCategorias is not a function
        expect(nombresDe(res.body)).toEqual(['Estrategia avanzada']);
    });

    test('F2 · editar las categorías de un juego responde 200 y las guarda (#24)', async () => {
        const cat = await categoria('Familiar', 'JUEGO');
        const creado = (await admin.post('/juegos').send(juegoValido({ nombre: 'Ticket to Ride' }))).body;
        const res = await admin.put(`/juegos/${creado.id}`).send({ categorias: [cat.id] });
        expect(res.status).toBe(200); // antes 500
        expect(nombresDe(res.body)).toEqual(['Familiar']);
    });

    test('F2b · reasignar categorías varias veces: quitar, volver a poner y repetir un id (#24)', async () => {
        const a = await categoria('Party', 'JUEGO');
        const b = await categoria('Cartas', 'JUEGO');
        const j = (await admin.post('/juegos').send(juegoValido({ nombre: 'Codenames', categorias: [a.id, b.id] })))
            .body;
        expect(nombresDe(j)).toEqual(['Cartas', 'Party']);

        const soloA = await admin.put(`/juegos/${j.id}`).send({ categorias: [a.id] });
        expect(soloA.status).toBe(200);
        expect(nombresDe(soloA.body)).toEqual(['Party']);

        const otraVez = await admin.put(`/juegos/${j.id}`).send({ categorias: [a.id, b.id, b.id] });
        expect(otraVez.status).toBe(200);
        expect(nombresDe(otraVez.body)).toEqual(['Cartas', 'Party']);

        const editarSinCategorias = await admin.put(`/juegos/${j.id}`).send({ jugadores_max: 8 });
        expect(nombresDe(editarSinCategorias.body)).toEqual(['Cartas', 'Party']); // no las toca

        const ninguna = await admin.put(`/juegos/${j.id}`).send({ categorias: [] });
        expect(ninguna.status).toBe(200);
        expect(nombresDe(ninguna.body)).toEqual([]);
    });

    // Una sola edición que quita una y pone otra: Sequelize lo hacía en paralelo en la transacción (#498)
    test('F2b · cambiar una categoría por otra conserva la que sigue (#498)', async () => {
        const [a, b, c] = [
            await categoria('Dados', 'JUEGO'),
            await categoria('Roles', 'JUEGO'),
            await categoria('Solitarios', 'JUEGO')
        ];
        const juego = (
            await admin.post('/juegos').send(juegoValido({ nombre: 'Roll Player', categorias: [a.id, b.id] }))
        ).body;
        const deB = { where: { juego_id: juego.id, categoria_id: b.id } };
        const antes = await JuegoCategoria.findOne(deB);

        const res = await admin.put(`/juegos/${juego.id}`).send({ categorias: [b.id, c.id] });
        expect(res.status).toBe(200);
        expect(nombresDe(res.body)).toEqual(['Roles', 'Solitarios']);
        expect((await JuegoCategoria.findOne(deB)).createdAt).toEqual(antes.createdAt); // no se borra y se crea
    });

    test('F2c · crear con una categoría que no existe responde 400 y no crea el juego (#24)', async () => {
        const res = await admin.post('/juegos').send(juegoValido({ nombre: 'Juego huérfano', categorias: [999999] }));
        expect(res.status).toBe(400);
        expect(await Juego.findOne({ where: { nombre: 'Juego huérfano' }, paranoid: false })).toBeNull();
    });

    test('F2d · editar con una categoría que no existe responde 400 y no cambia nada (#24)', async () => {
        const cat = await categoria('Abstracto', 'JUEGO');
        const j = (await admin.post('/juegos').send(juegoValido({ nombre: 'Azul', categorias: [cat.id] }))).body;
        const res = await admin.put(`/juegos/${j.id}`).send({ nombre: 'Azul cambiado', categorias: [999999] });
        expect(res.status).toBe(400);
        const guardado = (await admin.get(`/juegos/${j.id}`)).body;
        expect(guardado.nombre).toBe('Azul'); // la transacción deshace también el cambio de nombre
        expect(nombresDe(guardado)).toEqual(['Abstracto']);
    });

    test('C2 · crear un juego sin tiempo_partida responde 400, no 500 (#28)', async () => {
        const { tiempo_partida: _omitido, ...sinTiempo } = juegoValido({ nombre: 'Uno' });
        const res = await admin.post('/juegos').send(sinTiempo);
        expect(res.status).toBe(400); // antes 500: la columna es NOT NULL y el modelo no lo validaba
    });
});

describe('Pisos y mesas', () => {
    test('el ADMIN crea un piso con una mesa, edita la mesa y desactiva los dos (RN-09, #48)', async () => {
        const piso = await admin.post('/pisos').send({ nombre: 'Terraza', numero: 5 });
        expect(piso.status).toBe(201);
        const mesa = await admin.post('/mesas').send({ nombre: 'Terraza 1', numero: 51, piso_id: piso.body.id });
        expect(mesa.status).toBe(201);
        const editada = await admin.put(`/mesas/${mesa.body.id}`).send({ cantidadMaxima: 6 });
        expect(editada.status).toBe(200);
        expect(editada.body.cantidadMaxima).toBe(6);
        expect((await admin.put(`/mesas/${mesa.body.id}`).send({ activo: false })).status).toBe(200);
        expect((await admin.put(`/pisos/${piso.body.id}`).send({ activo: false })).status).toBe(200);
    });

    test('una mesa sin número o sin piso responde 400', async () => {
        expect((await admin.post('/mesas').send({ nombre: 'Sin piso', numero: 60 })).status).toBe(400);
    });

    test('la capacidad máxima no puede ser menor a la mínima', async () => {
        const piso = (await admin.get('/pisos')).body[0];
        const res = await admin
            .post('/mesas')
            .send({ nombre: 'Al revés', numero: 61, piso_id: piso.id, cantidadMinima: 4, cantidadMaxima: 2 });
        expect(res.status).toBeGreaterThanOrEqual(400);
        expect(res.status).toBeLessThan(500);
    });

    test('T4 · crear una mesa sin nombre responde 400, no 500 (#28)', async () => {
        const piso = (await admin.get('/pisos')).body[0];
        const res = await admin.post('/mesas').send({ numero: 62, piso_id: piso.id });
        expect(res.status).toBe(400); // antes 500: la columna es NOT NULL y el modelo no lo validaba
    });

    describe('número de mesa único por piso (#48, #274)', () => {
        let piso;
        let otroPiso;
        const mesa = (numero, pisoId = piso.id, nombre = `Mesa ${numero}`) =>
            admin.post('/mesas').send({ nombre, numero, piso_id: pisoId });

        beforeAll(async () => {
            piso = (await admin.post('/pisos').send({ nombre: 'Mezanine', numero: 7 })).body;
            otroPiso = (await admin.post('/pisos').send({ nombre: 'Sótano', numero: -1 })).body;
        });

        test('crear o editar con un número que ya existe en el piso responde 409', async () => {
            expect((await mesa(701)).status).toBe(201);
            const repetida = await mesa(701, piso.id, 'Otra 701');
            expect(repetida.status).toBe(409);
            expect(repetida.body.message).toBe('Ya existe una mesa con ese número en ese piso.');

            const otra = (await mesa(702)).body;
            expect((await admin.put(`/mesas/${otra.id}`).send({ numero: 701 })).status).toBe(409);
        });

        test('el mismo número en otro piso sí se puede, y mudar la mesa a un piso donde ya está, no', async () => {
            expect((await mesa(711)).status).toBe(201);
            const enOtroPiso = await mesa(711, otroPiso.id);
            expect(enOtroPiso.status).toBe(201);
            expect((await admin.put(`/mesas/${enOtroPiso.body.id}`).send({ piso_id: piso.id })).status).toBe(409);
        });

        test('una mesa desactivada conserva su número; cambiándole el número, se libera', async () => {
            const desactivada = (await mesa(721)).body;
            expect((await admin.put(`/mesas/${desactivada.id}`).send({ activo: false })).status).toBe(200);
            expect((await mesa(721)).status).toBe(409);

            // Las mesas ya no se borran (RN-09, #48): para reusar el número, se le cambia a la vieja
            expect((await admin.put(`/mesas/${desactivada.id}`).send({ numero: 7210 })).status).toBe(200);
            expect((await mesa(721)).status).toBe(201);
        });

        test('dos altas simultáneas con el mismo número dejan una sola mesa', async () => {
            const rondas = 10;
            const estados = await repetirCarrera(rondas, (n) => [mesa(800 + n), mesa(800 + n, piso.id, 'Gemela')]);
            expect(estados).toEqual(Array(rondas).fill([201, 409]));
            const [[{ filas }]] = await sequelize.query(
                'SELECT count(*)::int AS filas FROM mesa WHERE piso_id = :piso AND numero BETWEEN 801 AND 810 AND "deletedAt" IS NULL',
                { replacements: { piso: piso.id } }
            );
            expect(filas).toBe(rondas);
        });
    });
});

describe('Empleados', () => {
    test('C3 · la dirección de un empleado nuevo se guarda (#28)', async () => {
        const res = await admin.post('/empleados').send({
            nombre: 'Empleado con dirección',
            ci: '8888888LP',
            contrasenia: 'una-contrasenia',
            rol: 'MESERO',
            direccion: 'Calle Falsa 123'
        });
        expect(res.status).toBe(201);
        const [[fila]] = await sequelize.query("SELECT direccion FROM empleado WHERE ci = '8888888LP'");
        expect(fila.direccion).toBe('Calle Falsa 123'); // antes null: el modelo no tenía el campo
    });
});
