'use strict';

// npm run catalogo:cargar (#217, D6 de #213): carga el catálogo inicial (los juegos y el menú de la
// landing de Alex) desde backend/datos/catalogo-inicial/, en un servidor real o en desarrollo.
//
// Por qué un comando y no el seed ni una migración:
// - El seed no corre en un servidor (#188) y se recarga antes de cada archivo de pruebas, que dependen
//   de sus datos ("Catan", "Cappuccino"): con 279 filas más serían más lentas y el catálogo nunca
//   llegaría a producción.
// - Lo que carga una migración ya no se puede corregir con otra sin pisar lo que el admin cambió, y su
//   `down` borraría juegos que ya tienen órdenes.
//
// Qué hace:
// - Agrega los juegos y productos cuyo nombre (sin distinguir mayúsculas ni tildes) no existe entre los
//   no borrados, y crea las categorías que les falten, con su tipo. Lo que ya existe NO se toca: si el
//   admin cambió un precio o una descripción, correrlo otra vez no lo pisa.
// - Todo va en una transacción: si una fila falla, no queda nada a medias.
// - No crea usuarios, mesas, tamaños ni configuración. Los juegos quedan sin tamaño (P-36): el POS no los
//   presta (409 JUEGO_SIN_TAMANO) hasta que el admin les asigne uno.
//
// Límite conocido: compara por nombre. Si el admin renombra un juego o producto cargado y se vuelve a
// correr el comando, el nombre original se agrega otra vez. Está pensado para correrse una vez por base.

const fs = require('fs');
const path = require('path');

require('../src/config/env');

const CARPETA_DATOS = path.join(__dirname, '..', 'datos', 'catalogo-inicial');

// Clave del bloqueo de PostgreSQL que impide que dos cargas corran a la vez (cada una vería que el
// juego "no existe" y los dos lo agregarían). Es un bloqueo "consultivo": no bloquea ninguna tabla, solo
// a quien pida la misma clave, y se suelta solo al terminar la transacción.
const CLAVE_BLOQUEO = 'drg:catalogo:cargar';

// 'Ark Nova ', 'ARK NOVA' → 'ark nova': cómo se decide que un nombre "ya existe"
function clave(texto) {
    return String(texto).normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

function leerCatalogoInicial(carpeta = CARPETA_DATOS) {
    const leer = (archivo) => JSON.parse(fs.readFileSync(path.join(carpeta, archivo), 'utf8'));
    return { juegos: leer('juegos.json'), productos: leer('productos.json') };
}

// Devuelve cuántos juegos, productos y categorías agregó y cuántos ya estaban.
async function cargarCatalogo(catalogo, modelos = require('../src/models')) {
    const { Juego, Producto, Categoria, JuegoCategoria, ProductoCategoria, sequelize } = modelos;
    const resumen = {
        juegos: { agregados: 0, yaEstaban: 0 },
        productos: { agregados: 0, yaEstaban: 0 },
        categorias: { agregadas: 0 }
    };

    await sequelize.transaction(async (transaction) => {
        await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:clave))', {
            replacements: { clave: CLAVE_BLOQUEO },
            transaction
        });

        // Las consultas de modelos con borrado lógico ya dejan fuera las filas borradas
        const categorias = new Map(
            (await Categoria.findAll({ attributes: ['id', 'nombre', 'tipo'], transaction })).map((c) => [
                `${c.tipo}|${clave(c.nombre)}`,
                c.id
            ])
        );
        // Solo se crea una categoría cuando un juego o producto nuevo la usa
        async function idCategoria(nombre, tipo) {
            const k = `${tipo}|${clave(nombre)}`;
            if (!categorias.has(k)) {
                const nueva = await Categoria.create({ nombre, tipo }, { transaction });
                categorias.set(k, nueva.id);
                resumen.categorias.agregadas += 1;
            }
            return categorias.get(k);
        }

        const nombresDe = async (Modelo) =>
            new Set((await Modelo.findAll({ attributes: ['nombre'], transaction })).map((fila) => clave(fila.nombre)));

        const juegosExistentes = await nombresDe(Juego);
        for (const { categorias: generos = [], ...datos } of catalogo.juegos) {
            if (juegosExistentes.has(clave(datos.nombre))) {
                resumen.juegos.yaEstaban += 1;
                continue;
            }
            const juego = await Juego.create({ ...datos, tamano_id: null }, { transaction });
            const filas = [];
            for (const genero of generos)
                filas.push({ juego_id: juego.id, categoria_id: await idCategoria(genero, 'JUEGO') });
            await JuegoCategoria.bulkCreate(filas, { transaction });
            juegosExistentes.add(clave(datos.nombre));
            resumen.juegos.agregados += 1;
        }

        const productosExistentes = await nombresDe(Producto);
        for (const { categoria, ...datos } of catalogo.productos) {
            if (productosExistentes.has(clave(datos.nombre))) {
                resumen.productos.yaEstaban += 1;
                continue;
            }
            const producto = await Producto.create(datos, { transaction });
            await ProductoCategoria.create(
                { producto_id: producto.id, categoria_id: await idCategoria(categoria, 'PRODUCTO') },
                { transaction }
            );
            productosExistentes.add(clave(datos.nombre));
            resumen.productos.agregados += 1;
        }
    });

    return resumen;
}

async function main() {
    const modelos = require('../src/models');
    modelos.sequelize.options.logging = false;
    try {
        const { juegos, productos, categorias } = await cargarCatalogo(leerCatalogoInicial(), modelos);
        console.log(
            `Catálogo inicial cargado: ${juegos.agregados} juegos nuevos (${juegos.yaEstaban} ya estaban), ` +
                `${productos.agregados} productos nuevos (${productos.yaEstaban} ya estaban) y ` +
                `${categorias.agregadas} categorías nuevas.`
        );
        if (juegos.agregados > 0) {
            console.log(
                'Los juegos nuevos no tienen tamaño: el POS no los presta hasta que el admin les ponga uno ' +
                    '(panel de administración → Gestionar productos → Juegos).'
            );
        }
    } finally {
        await modelos.sequelize.close();
    }
}

if (require.main === module) {
    main().catch((error) => {
        console.error(`No se pudo cargar el catálogo (la base quedó como estaba): ${error.message}`);
        process.exit(1);
    });
}

module.exports = { cargarCatalogo, leerCatalogoInicial, clave, CARPETA_DATOS };
