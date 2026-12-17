'use strict';

// Migración de #216 (campos del catálogo para la landing y categoria.tipo) con datos, no solo en una
// base vacía: up → down → up sin perder filas ni relaciones. Jest corre los archivos de a uno
// (maxWorkers: 1), así que este archivo puede bajar y volver a subir la migración; la deja migrada,
// como estaba, y el archivo siguiente vuelve a sembrar la base.
const { Sequelize } = require('sequelize');
const { sequelize } = require('../../src/models');
const migracion = require('../../src/migrations/20261215100000-agregar-campos-catalogo-landing');
// #274: el índice categoria_nombre_unico usa categoria.tipo, que esta migración quita al bajar (y con
// la columna se va el índice). Se baja antes y se sube después, así el archivo deja la base como la
// encontró (como migracionPuntos con la del canje).
const restricciones = require('../../src/migrations/20261217100000-agregar-restricciones-unicas');

const qi = sequelize.getQueryInterface();
const filas = async (sql, replacements) => (await sequelize.query(sql, { replacements }))[0];
const columnas = async (tabla) =>
    (await filas('SELECT column_name FROM information_schema.columns WHERE table_name = :tabla', { tabla })).map(
        (c) => c.column_name
    );
const cuenta = async (tabla) => Number((await filas(`SELECT count(*) AS n FROM ${tabla}`))[0].n);

// Relaciones por nombre (de juego o producto → nombre de la categoría), también de filas borradas
const relaciones = async () => ({
    juegos: (
        await filas(
            `SELECT j.nombre AS de, c.nombre AS categoria FROM juego_categoria jc
             JOIN juego j ON j.id = jc.juego_id JOIN categoria c ON c.id = jc.categoria_id ORDER BY 1, 2`
        )
    ).map((r) => `${r.de} → ${r.categoria}`),
    productos: (
        await filas(
            `SELECT p.nombre AS de, c.nombre AS categoria FROM producto_categoria pc
             JOIN producto p ON p.id = pc.producto_id JOIN categoria c ON c.id = pc.categoria_id ORDER BY 1, 2`
        )
    ).map((r) => `${r.de} → ${r.categoria}`)
});
const tipos = async () =>
    (await filas('SELECT nombre, tipo, "deletedAt" IS NOT NULL AS borrada FROM categoria ORDER BY nombre, tipo')).map(
        (c) => `${c.nombre}: ${c.tipo}${c.borrada ? ' (borrada)' : ''}`
    );

const insertarCategoria = async (nombre, borrada = false) =>
    (
        await filas(
            `INSERT INTO categoria (nombre, "createdAt", "updatedAt", "deletedAt")
             VALUES (:nombre, now(), now(), ${borrada ? 'now()' : 'NULL'}) RETURNING id`,
            { nombre }
        )
    )[0].id;
const idDe = async (tabla, nombre) => (await filas(`SELECT id FROM ${tabla} WHERE nombre = :nombre`, { nombre }))[0].id;
const relacionar = (tabla, columna, id, categoriaId) =>
    sequelize.query(
        `INSERT INTO ${tabla} (${columna}, categoria_id, "createdAt", "updatedAt") VALUES (${id}, ${categoriaId}, now(), now())`
    );

let antes;

beforeAll(async () => {
    // Datos con campos nuevos cargados, para ver que down los quita sin tocar las filas
    await sequelize.query(
        "UPDATE juego SET descripcion = 'Comercio en una isla', dificultad = 'MEDIO', edad_minima = 10, tiempo_partida_min = 60 WHERE nombre = 'Catan'"
    );
    await sequelize.query("UPDATE producto SET descripcion = 'Espresso y leche' WHERE nombre = 'Cappuccino'");
    antes = { juegos: await cuenta('juego'), productos: await cuenta('producto'), relaciones: await relaciones() };
});

test('down quita las columnas nuevas y sus CHECK, sin perder juegos, productos ni relaciones', async () => {
    await restricciones.down(qi, Sequelize);
    await migracion.down(qi, Sequelize);

    for (const c of ['descripcion', 'dificultad', 'edad_minima', 'tiempo_partida_min']) {
        expect(await columnas('juego')).not.toContain(c);
    }
    expect(await columnas('producto')).not.toContain('descripcion');
    expect(await columnas('categoria')).not.toContain('tipo');
    expect(await cuenta('juego')).toBe(antes.juegos);
    expect(await cuenta('producto')).toBe(antes.productos);
    expect(await relaciones()).toEqual(antes.relaciones);
});

test('up clasifica las categorías: de juegos, de productos, sin uso, borradas y usadas por los dos', async () => {
    // Datos como los de antes de #216: una categoría usada por un juego Y un producto ("Clásicos"),
    // una sin uso y una borrada que tenía un juego
    const clasicos = await insertarCategoria('Clásicos');
    await relacionar('juego_categoria', 'juego_id', await idDe('juego', 'Catan'), clasicos);
    await relacionar('juego_categoria', 'juego_id', await idDe('juego', 'Exploding Kittens'), clasicos);
    await relacionar('producto_categoria', 'producto_id', await idDe('producto', 'Cappuccino'), clasicos);
    await insertarCategoria('Sin uso');
    const viejaBorrada = await insertarCategoria('Vieja', true);
    await relacionar('juego_categoria', 'juego_id', await idDe('juego', 'Catan'), viejaBorrada);
    const relacionesAntes = await relaciones();
    const aviso = jest.spyOn(console, 'warn').mockImplementation(() => {});

    await migracion.up(qi, Sequelize);
    await restricciones.up(qi, Sequelize);

    expect(await tipos()).toEqual([
        'Cafetería: PRODUCTO',
        'Clásicos: JUEGO',
        'Clásicos: PRODUCTO',
        'Comida: PRODUCTO',
        'Estrategia: JUEGO',
        'Party Games: JUEGO',
        'Sin uso: PRODUCTO',
        'Vieja: JUEGO (borrada)'
    ]);
    // Las mismas relaciones por nombre: los juegos de "Clásicos" pasaron a la copia de tipo JUEGO
    expect(await relaciones()).toEqual(relacionesAntes);
    const [[copia]] = await sequelize.query("SELECT id FROM categoria WHERE nombre = 'Clásicos' AND tipo = 'JUEGO'");
    expect(await filas('SELECT juego_id FROM juego_categoria WHERE categoria_id = :id', { id: copia.id })).toHaveLength(
        2
    );
    expect(await filas('SELECT 1 FROM juego_categoria WHERE categoria_id = :id', { id: clasicos })).toHaveLength(0);
    expect(aviso).toHaveBeenCalledWith(expect.stringMatching(/1 categoría\(s\).*"Clásicos"/));
    aviso.mockRestore();

    // Ningún juego quedó con una categoría de productos ni al revés
    expect(
        await filas(
            `SELECT 1 FROM juego_categoria jc JOIN categoria c ON c.id = jc.categoria_id WHERE c.tipo <> 'JUEGO'
             UNION ALL
             SELECT 1 FROM producto_categoria pc JOIN categoria c ON c.id = pc.categoria_id WHERE c.tipo <> 'PRODUCTO'`
        )
    ).toHaveLength(0);
    // tipo quedó obligatorio
    const [[tipo]] = await sequelize.query(
        "SELECT is_nullable FROM information_schema.columns WHERE table_name = 'categoria' AND column_name = 'tipo'"
    );
    expect(tipo.is_nullable).toBe('NO');
});

test('down y up otra vez no pierden filas ni relaciones, y no crean más copias', async () => {
    const relacionesAntes = await relaciones();
    const categoriasAntes = await cuenta('categoria');

    await restricciones.down(qi, Sequelize);
    await migracion.down(qi, Sequelize);
    await migracion.up(qi, Sequelize);
    await restricciones.up(qi, Sequelize);

    expect(await relaciones()).toEqual(relacionesAntes);
    expect(await cuenta('categoria')).toBe(categoriasAntes); // la copia de "Clásicos" ya no es mixta
    expect(await cuenta('juego')).toBe(antes.juegos);
    expect(await cuenta('producto')).toBe(antes.productos);
    // Los CHECK volvieron
    await expect(sequelize.query("UPDATE juego SET dificultad = 'Rara' WHERE nombre = 'Catan'")).rejects.toThrow(
        /juego_dificultad_valida/
    );
});
