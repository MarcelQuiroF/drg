'use strict';

// Conversión del catálogo de la landing de Alex a los JSON del catálogo inicial (#217, D6 de #213).
//
//   node scripts/convertirCatalogoLanding.js      (desde backend/; después, npm run format en la raíz)
//
// Lee landing/public/Juegos.xlsx y Menu.xlsx y escribe en backend/datos/catalogo-inicial/:
//   - juegos.json y productos.json: lo que carga `npm run catalogo:cargar`
//   - LIMPIEZA.md: cada corrección hecha a los datos, para que Marcelo y Alex la revisen
//
// Se corrió una vez para el PR de #217. Queda en el repo para que se vea de dónde salió cada dato y para
// que la prueba compruebe que los JSON no se editaron a mano. Si el Excel cambia, se vuelve a correr:
// un género o un nombre que no esté en los mapas de abajo detiene la conversión, para que alguien
// decida cómo se limpia en lugar de dejarlo pasar tal cual.

const fs = require('fs');
const path = require('path');
const xlsx = require('xlsx');

const RAIZ = path.join(__dirname, '..', '..');
const RUTAS = {
    juegos: path.join(RAIZ, 'landing', 'public', 'Juegos.xlsx'),
    menu: path.join(RAIZ, 'landing', 'public', 'Menu.xlsx'),
    fotos: path.join(RAIZ, 'landing', 'public', 'juegos'),
    salida: path.join(__dirname, '..', 'datos', 'catalogo-inicial')
};

// Las fotos se sirven en /juegos/ (app.js) y la landing las publica en la misma ruta (Cloudflare Pages)
const PREFIJO_IMAGEN = '/juegos/';

// La misma comparación de nombres que usa la carga: sin mayúsculas, tildes ni espacios de más
const { clave } = require('./cargarCatalogo');

// Géneros escritos a mano en el Excel (159 distintos) → lista corta. La clave es el texto sin mayúsculas
// ni tildes; null = no es un género y se descarta. Solo se juntan errores de tipeo, tildes, singular y
// plural, y sinónimos claros (lucha y pelea = Combate; deck building = Construcción de mazos). Lo que
// junta por significado y no por escritura va marcado en LIMPIEZA.md para que Alex lo revise.
const GENEROS = {
    // Juntados por escritura (errores, tildes, plural)
    abstracto: 'Abstracto',
    accion: 'Acción',
    adultos: 'Adultos',
    agilidad: 'Agilidad',
    agricultura: 'Agricultura',
    animales: 'Animales',
    apuestas: 'Apuestas',
    arabe: 'Árabe',
    artas: 'Cartas',
    asesinato: 'Asesinato',
    avantura: 'Aventura',
    aventura: 'Aventura',
    aventuras: 'Aventura',
    aviacion: 'Aviación',
    baile: 'Baile',
    bazas: 'Bazas',
    caombate: 'Combate',
    carrearas: 'Carreras',
    carreras: 'Carreras',
    cartas: 'Cartas',
    'ciencia ficcion': 'Ciencia ficción',
    civilizacion: 'Civilización',
    clasico: 'Clásico',
    'clasico de tablero': 'Clásico',
    'coleccion de items': 'Colección de ítems',
    'colocacion de losetas': 'Colocación de losetas',
    losetas: 'Colocación de losetas',
    'colocacion de trabajador': 'Colocación de trabajadores',
    'colocacion de trabajadores': 'Colocación de trabajadores',
    colores: 'Colores',
    combate: 'Combate',
    comercio: 'Comercio',
    comida: 'Comida',
    concentracion: 'Concentración',
    conexiones: 'Conexiones',
    construccion: 'Construcción',
    'construccion de mazos': 'Construcción de mazos',
    'construccion de patrones': 'Construcción de patrones',
    'construccion de territorio': 'Construcción de territorio',
    'onstruccion de territorio': 'Construcción de territorio',
    'control de territorio': 'Control de territorio',
    cooperativo: 'Cooperativo',
    dados: 'Dados',
    decisiones: 'Decisiones',
    dedeccion: 'Deducción',
    deduccion: 'Deducción',
    deportes: 'Deportes',
    destreza: 'Destreza',
    draft: 'Draft',
    economia: 'Economía',
    economico: 'Economía',
    'edad antigua': 'Edad antigua',
    educativo: 'Educativo',
    egociacion: 'Negociación',
    emparejamiento: 'Emparejamiento',
    espionaje: 'Espionaje',
    estrategia: 'Estrategia',
    eurogames: 'Eurogame',
    exploracion: 'Exploración',
    'exploracion espacial': 'Exploración espacial',
    fabricacion: 'Industria',
    familia: 'Familiar',
    familiar: 'Familiar',
    fanatasia: 'Fantasía',
    fantacia: 'Fantasía',
    fantasia: 'Fantasía',
    farolear: 'Faroleo',
    faroleo: 'Faroleo',
    'forzar la suerte': 'Forzar la suerte',
    'gestion de mano': 'Gestión de mano',
    'gestion de recursos': 'Gestión de recursos',
    guerra: 'Guerra',
    horror: 'Terror',
    humor: 'Humor',
    'humor negro': 'Humor',
    industria: 'Industria',
    industrial: 'Industria',
    infantil: 'Infantil',
    'juego de palabras': 'Palabras',
    laberinto: 'Laberinto',
    mafia: 'Mafia',
    manufactura: 'Industria',
    maritimo: 'Marítimo',
    matematicas: 'Números',
    matematico: 'Números',
    mayorias: 'Mayorías',
    medico: 'Médico',
    medieval: 'Medieval',
    'medio ambiente': 'Medio ambiente',
    medioambiental: 'Medio ambiente',
    ambiental: 'Medio ambiente',
    memoria: 'Memoria',
    miniatura: 'Miniaturas',
    miniaturas: 'Miniaturas',
    misterio: 'Misterio',
    mitologia: 'Mitología',
    musica: 'Música',
    negociacion: 'Negociación',
    negociasion: 'Negociación',
    negocioasion: 'Negociación',
    numeros: 'Números',
    palabras: 'Palabras',
    party: 'Party',
    piratas: 'Piratas',
    politica: 'Política',
    politico: 'Política',
    prehistorico: 'Prehistórico',
    puzle: 'Puzle',
    puzles: 'Puzle',
    puzzle: 'Puzle',
    puzzles: 'Puzle',
    renacimiento: 'Renacimiento',
    'roles ocultos': 'Roles ocultos',
    subastas: 'Subastas',
    supervivencia: 'Supervivencia',
    tematico: 'Temático',
    terror: 'Terror',
    tesoros: 'Tesoros',
    'tiempo real': 'Tiempo real',
    'toma eso': 'Toma eso',
    traision: 'Traición',
    transporte: 'Transporte',
    trenes: 'Trenes',
    trivias: 'Trivia',
    vaqueros: 'Vaqueros',
    votacion: 'Votación',
    zombies: 'Zombies',
    // Juntados por significado (revisar con Alex)
    'agilidad visual': 'Agilidad',
    'estrategia abstracta': 'Abstracto',
    'deck building': 'Construcción de mazos',
    edificacion: 'Construcción',
    'dominacion de territorio': 'Control de territorio',
    'dominio de territorio': 'Control de territorio',
    'dominio territorial': 'Control de territorio',
    lucha: 'Combate',
    pelea: 'Combate',
    nautico: 'Marítimo',
    vuelo: 'Aviación',
    wargame: 'Guerra',
    'segunda guerra mundial': 'Guerra',
    rompecabezas: 'Puzle',
    'basado en un videojuego': 'Temático',
    'serie de tv': 'Temático',
    comic: 'Temático',
    // No son géneros: comentarios o una palabra que vale para todos los juegos de mesa
    'muy parecido al uno': null,
    tablero: null
};

// Las que se juntan por significado, para marcarlas en LIMPIEZA.md
const POR_SIGNIFICADO = new Set([
    'agilidad visual',
    'estrategia abstracta',
    'deck building',
    'edificacion',
    'dominacion de territorio',
    'dominio de territorio',
    'dominio territorial',
    'lucha',
    'pelea',
    'nautico',
    'vuelo',
    'wargame',
    'segunda guerra mundial',
    'rompecabezas',
    'basado en un videojuego',
    'serie de tv',
    'comic',
    'muy parecido al uno',
    'tablero'
]);

// Categorías del menú → nombre limpio y zona. ⚠ La zona es un valor de prueba hasta que el dueño la
// confirme (P-38): Pizzas y Otros → COCINA; Bebidas, Frappes y Cafés → CAFETERIA.
const CATEGORIAS_MENU = {
    pizzas: { nombre: 'Pizzas', zona: 'COCINA' },
    bebidas: { nombre: 'Bebidas', zona: 'CAFETERIA' },
    frappes: { nombre: 'Frappes', zona: 'CAFETERIA' },
    cafes: { nombre: 'Cafés', zona: 'CAFETERIA' },
    otros: { nombre: 'Otros', zona: 'COCINA' }
};

// Nombres del menú con errores de tipeo o sin tilde. Las filas con el mismo nombre (sin mayúsculas ni
// tildes) son variantes de un producto y tienen que quedar escritas igual.
const NOMBRES_MENU = {
    'draco clasica': 'Draco clásica',
    'elixir de dragon': 'Elixir de dragón',
    'brasa burbujeante': 'Brasa burbujeante',
    'manatial escarlata': 'Manantial Escarlata',
    'escama sombria': 'Escama sombría',
    'tormeta de hidra': 'Tormenta de Hidra',
    'brasa gelida': 'Brasa gélida',
    'brasa cramosa': 'Brasa Cremosa',
    'despertar del dragon': 'Despertar del dragón',
    'escama obsidiana gelida': 'Escama Obsidiana Gélida'
};

const texto = (valor) => (valor == null ? '' : String(valor).replace(/\s+/g, ' ').trim());
const textoONulo = (valor) => texto(valor) || null;

function leerHoja(ruta) {
    const libro = xlsx.readFile(ruta);
    return xlsx.utils.sheet_to_json(libro.Sheets[libro.SheetNames[0]], { defval: null });
}

function entero(valor, columna, fila) {
    const numero = Number(valor);
    if (!Number.isInteger(numero) || numero < 0) {
        throw new Error(`"${columna}" no es un número entero en la fila ${fila}: "${valor}".`);
    }
    return numero;
}

// '50 Bs.' → 50; '12,50 Bs' → 12.5
function precio(valor, fila) {
    const encontrado = texto(valor).match(/^(\d+(?:[.,]\d{1,2})?)\s*(Bs\.?)?$/i);
    if (!encontrado) throw new Error(`El precio de la fila ${fila} del menú no se entiende: "${valor}".`);
    return Number(encontrado[1].replace(',', '.'));
}

// El archivo de la foto tal como está en la carpeta. Linux distingue mayúsculas: "MONOPOLY.jpg" del Excel
// daría 404 en el servidor y en Cloudflare aunque en Windows se vea, porque el archivo es "monopoly.jpg".
function buscarFoto(nombre, fotos) {
    if (!nombre) return null;
    if (fotos.includes(nombre)) return nombre;
    return fotos.find((foto) => foto.toLowerCase() === nombre.toLowerCase()) ?? null;
}

function convertirJuegos(filas, fotos, limpieza) {
    return filas.map((fila, indice) => {
        const numeroFila = indice + 2;
        const nombre = texto(fila.name);
        if (!nombre) throw new Error(`Falta el nombre del juego en la fila ${numeroFila}.`);

        const categorias = [];
        for (const escrito of texto(fila.genres)
            .split(/[,;./\n]/)
            .map(texto)
            .filter(Boolean)) {
            const k = clave(escrito);
            if (!(k in GENEROS)) {
                throw new Error(
                    `Género sin limpiar en la fila ${numeroFila} ("${nombre}"): "${escrito}". Agrégalo a GENEROS.`
                );
            }
            const limpio = GENEROS[k];
            const uso = (limpieza.generos[k] ??= { escritos: new Set(), limpio, juegos: 0 });
            uso.escritos.add(escrito.toLowerCase());
            uso.juegos += 1;
            if (limpio && !categorias.includes(limpio)) categorias.push(limpio);
        }

        const imagenExcel = texto(fila.image);
        const foto = buscarFoto(imagenExcel, fotos);
        if (foto !== imagenExcel) limpieza.fotos.push({ nombre, excel: imagenExcel, archivo: foto });

        const minutosMin = entero(fila.minMinutes, 'minMinutes', numeroFila);
        const minutosMax = entero(fila.maxMinutes, 'maxMinutes', numeroFila);
        const tiempoEsperado = minutosMin === minutosMax ? `${minutosMin} min` : `${minutosMin} - ${minutosMax} min`;
        const tiempoExcel = texto(fila.time);
        if (tiempoExcel !== tiempoEsperado)
            limpieza.tiempos.push({ nombre, excel: tiempoExcel, minutosMin, minutosMax });

        const edad = texto(fila.age).match(/^(\d+)\s*\+?$/);
        if (fila.age != null && !edad)
            throw new Error(`La edad de la fila ${numeroFila} no se entiende: "${fila.age}".`);

        return {
            nombre,
            imagen: foto ? PREFIJO_IMAGEN + foto : null,
            jugadores_min: entero(fila.minPlayers, 'minPlayers', numeroFila),
            jugadores_max: entero(fila.maxPlayers, 'maxPlayers', numeroFila),
            tiempo_partida_min: minutosMin,
            tiempo_partida: minutosMax,
            // 'Medio-Dificil' → 'MEDIO_DIFICIL' lo hace el modelo; aquí queda ya en su forma final
            dificultad:
                textoONulo(fila.difficulty) &&
                clave(fila.difficulty)
                    .replace(/[\s-]+/g, '_')
                    .toUpperCase(),
            edad_minima: edad ? Number(edad[1]) : null,
            categorias,
            descripcion: textoONulo(fila.description)
        };
    });
}

function convertirMenu(filas, limpieza) {
    const leidas = filas.map((fila, indice) => {
        const numeroFila = indice + 2;
        const escrito = texto(fila.name);
        if (!escrito) throw new Error(`Falta el nombre del producto en la fila ${numeroFila} del menú.`);
        const categoria = CATEGORIAS_MENU[clave(fila.category)];
        if (!categoria) throw new Error(`Categoría del menú sin zona en la fila ${numeroFila}: "${fila.category}".`);
        const nombre = NOMBRES_MENU[clave(escrito)] ?? escrito;
        const yaAnotado = limpieza.nombresMenu.some((n) => n.excel === escrito);
        if (nombre !== escrito && !yaAnotado) limpieza.nombresMenu.push({ excel: escrito, limpio: nombre });
        return { numeroFila, nombre, categoria, fila };
    });

    // Cuántas filas tiene cada nombre: con más de una, la variante (el "detail") va en el nombre (D8)
    const filasPorNombre = {};
    for (const { nombre } of leidas) filasPorNombre[clave(nombre)] = (filasPorNombre[clave(nombre)] ?? 0) + 1;

    return leidas.map(({ numeroFila, nombre, categoria, fila }) => {
        let nombreFinal = nombre;
        if (filasPorNombre[clave(nombre)] > 1) {
            const variante = texto(fila.detail).toLowerCase().replace(/\.$/, '');
            if (!variante) throw new Error(`La fila ${numeroFila} del menú repite "${nombre}" sin variante.`);
            nombreFinal = `${nombre} (${variante})`;
            limpieza.variantes.push({ excel: `${texto(fila.name)} · ${texto(fila.detail)}`, limpio: nombreFinal });
        }
        const precioExcel = texto(fila.price);
        const valor = precio(precioExcel, numeroFila);
        limpieza.precios.push({ nombre: nombreFinal, excel: precioExcel, precio: valor });
        return {
            nombre: nombreFinal,
            categoria: categoria.nombre,
            zona: categoria.zona,
            precio: valor,
            descripcion: textoONulo(fila.description)
        };
    });
}

// Dos filas que el comando de carga tomaría por la misma (mismo nombre sin mayúsculas ni tildes)
function exigirNombresUnicos(filas, deQue) {
    const vistos = new Map();
    for (const { nombre } of filas) {
        const k = clave(nombre);
        if (vistos.has(k)) throw new Error(`Hay dos ${deQue} con el mismo nombre: "${vistos.get(k)}" y "${nombre}".`);
        vistos.set(k, nombre);
    }
}

function convertir(rutas = RUTAS) {
    const limpieza = { generos: {}, fotos: [], tiempos: [], nombresMenu: [], variantes: [], precios: [] };
    const fotos = fs.readdirSync(rutas.fotos);
    const juegos = convertirJuegos(leerHoja(rutas.juegos), fotos, limpieza);
    const productos = convertirMenu(leerHoja(rutas.menu), limpieza);
    exigirNombresUnicos(juegos, 'juegos');
    exigirNombresUnicos(productos, 'productos');
    return { juegos, productos, limpieza };
}

const celda = (valor) => String(valor ?? '—').replace(/\|/g, '\\|');

function tablaLimpieza({ juegos, productos, limpieza }) {
    // Por género limpio y, dentro de cada uno, el más usado primero; los descartados al final
    const generos = Object.entries(limpieza.generos).sort(([, a], [, b]) => {
        if (!a.limpio || !b.limpio) return (a.limpio ? 0 : 1) - (b.limpio ? 0 : 1);
        return a.limpio.localeCompare(b.limpio, 'es') || b.juegos - a.juegos;
    });
    const limpios = new Set(juegos.flatMap((juego) => juego.categorias));
    const lineas = [
        '# Limpieza del catálogo de la landing (#217)',
        '',
        '> Archivo generado por `backend/scripts/convertirCatalogoLanding.js`: no se edita a mano. Para cambiar una corrección, se cambia el mapa del script y se vuelve a correr.',
        '',
        `Resultado: **${juegos.length} juegos** con **${limpios.size} géneros** (de ${generos.length} escritos distintos) y **${productos.length} productos** en ${new Set(productos.map((p) => p.categoria)).size} categorías.`,
        '',
        '## 1. Géneros de los juegos',
        '',
        'Se juntan errores de tipeo, tildes, mayúsculas y singular o plural. Las filas marcadas con 🔍 juntan **por significado** y conviene que las revise Alex. "Se descarta" = no es un género.',
        '',
        '| Escrito en el Excel | Queda como | Juegos | |',
        '|---|---|---|---|'
    ];
    for (const [k, uso] of generos) {
        const escritos = [...uso.escritos].sort().join(', ');
        const marca = POR_SIGNIFICADO.has(k) ? '🔍' : '';
        lineas.push(
            `| ${celda(escritos)} | ${uso.limpio ? celda(uso.limpio) : '_se descarta_'} | ${uso.juegos} | ${marca} |`
        );
    }

    lineas.push(
        '',
        '## 2. Fotos de juegos',
        '',
        'El Excel nombra la foto con otras mayúsculas que el archivo. En Windows se ve igual, pero el servidor (Linux) y Cloudflare distinguen mayúsculas y responderían 404. Se usa el nombre real del archivo; sin archivo, el juego queda sin foto.',
        '',
        '| Juego | En el Excel | Archivo usado |',
        '|---|---|---|'
    );
    for (const foto of limpieza.fotos) {
        lineas.push(
            `| ${celda(foto.nombre)} | ${celda(foto.excel || '(vacío)')} | ${celda(foto.archivo || 'sin foto')} |`
        );
    }

    lineas.push(
        '',
        '## 3. Tiempos de partida',
        '',
        'El texto de la columna `time` no coincide con `minMinutes` y `maxMinutes`. **Mandan los números**: `tiempo_partida_min` y `tiempo_partida` (el máximo).',
        '',
        '| Juego | Texto del Excel | Queda (min) |',
        '|---|---|---|'
    );
    for (const t of limpieza.tiempos) {
        lineas.push(`| ${celda(t.nombre)} | ${celda(t.excel)} | ${t.minutosMin} - ${t.minutosMax} |`);
    }

    lineas.push(
        '',
        '## 4. Nombres del menú',
        '',
        'Errores de tipeo y tildes. Las variantes de un mismo producto quedan escritas igual.',
        '',
        '| En el Excel | Queda como |',
        '|---|---|'
    );
    for (const n of limpieza.nombresMenu) lineas.push(`| ${celda(n.excel)} | ${celda(n.limpio)} |`);

    lineas.push(
        '',
        '## 5. Variantes del menú (D8 de #213)',
        '',
        'Un nombre con más de una fila es un producto por variante, con la variante (columna `detail`) entre paréntesis. En un nombre con una sola fila, el `detail` no se usa (mezcla sabores como "Chocolate" y "Canela").',
        '',
        '| En el Excel (nombre · detail) | Producto |',
        '|---|---|'
    );
    for (const v of limpieza.variantes) lineas.push(`| ${celda(v.excel)} | ${celda(v.limpio)} |`);

    lineas.push(
        '',
        '## 6. Precios y zonas del menú',
        '',
        '⚠ **Valores de prueba, pendientes de definir con el dueño.** El precio de la landing pasa a ser lo que cobra el POS (P-37) y la zona decide a qué comanda va cada producto (P-38). El admin los puede cambiar en el panel y `catalogo:cargar` no los vuelve a pisar.',
        '',
        '| Producto | Categoría | Zona | Precio en el Excel | Precio (Bs) |',
        '|---|---|---|---|---|'
    );
    for (const p of productos) {
        const excel = limpieza.precios.find((x) => x.nombre === p.nombre).excel;
        lineas.push(`| ${celda(p.nombre)} | ${p.categoria} | ${p.zona} | ${celda(excel)} | ${p.precio.toFixed(2)} |`);
    }
    return `${lineas.join('\n')}\n`;
}

function main() {
    const resultado = convertir();
    fs.mkdirSync(RUTAS.salida, { recursive: true });
    const escribir = (archivo, contenido) => fs.writeFileSync(path.join(RUTAS.salida, archivo), contenido);
    escribir('juegos.json', `${JSON.stringify(resultado.juegos, null, 4)}\n`);
    escribir('productos.json', `${JSON.stringify(resultado.productos, null, 4)}\n`);
    escribir('LIMPIEZA.md', tablaLimpieza(resultado));
    console.log(
        `Listo: ${resultado.juegos.length} juegos y ${resultado.productos.length} productos en ${path.relative(RAIZ, RUTAS.salida)}. ` +
            'Corre `npm run format` en la raíz para dejar los JSON con el formato del repo.'
    );
}

if (require.main === module) {
    try {
        main();
    } catch (error) {
        console.error(`No se pudo convertir el catálogo: ${error.message}`);
        process.exit(1);
    }
}

module.exports = { convertir, RUTAS };
