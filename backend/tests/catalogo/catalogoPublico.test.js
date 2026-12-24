'use strict';

// #218 (I-5 del plan de #213): GET /api/v1/publico/catalogo, la ruta anónima de la que lee la landing.
// Lo que más importa probar: que NO salga nada interno (lista blanca de campos), que no salga lo
// desactivado o borrado, y que el CORS sea solo de esta ruta y solo del origen de la landing.
const request = require('supertest');
const app = require('../../src/app');
const { comoRol, anonimo } = require('../soporte/api');
const { tamano } = require('../soporte/datos');
const { Juego, Producto } = require('../../src/models');
const { reiniciarLimites, LIMITES } = require('../../src/middlewares/catalogoPublico');

const RUTA = '/api/v1/publico/catalogo';
const LANDING = 'https://landing.example'; // el de tests/soporte/entorno.js

let admin;
let generoA;
let generoB;
let comidas;
let bebidas;
let grande;

const pedir = (ip = '203.0.113.20') => request(app).get(RUTA).set('X-Forwarded-For', ip);

beforeAll(async () => {
    admin = await comoRol('ADMIN');
    grande = await tamano('Grande');
    generoA = (await admin.post('/categorias').send({ nombre: 'Estrategia 218', tipo: 'JUEGO' })).body;
    generoB = (await admin.post('/categorias').send({ nombre: 'Cooperativo 218', tipo: 'JUEGO' })).body;
    comidas = (await admin.post('/categorias').send({ nombre: 'Comidas 218', tipo: 'PRODUCTO' })).body;
    bebidas = (await admin.post('/categorias').send({ nombre: 'Bebidas 218', tipo: 'PRODUCTO' })).body;
});

beforeEach(reiniciarLimites);

const crearJuego = async (datos = {}) => {
    const res = await admin.post('/juegos').send({
        nombre: 'Juego 218',
        tamano_id: grande.id,
        jugadores_min: 2,
        jugadores_max: 4,
        tiempo_partida: 45,
        ...datos
    });
    expect(res.status).toBe(201);
    return res.body;
};

const crearProducto = async (datos = {}) => {
    const res = await admin.post('/productos').send({ nombre: 'Producto 218', precio: 50, zona: 'COCINA', ...datos });
    expect(res.status).toBe(201);
    return res.body;
};

const nombresDeJuegos = (res) => res.body.juegos.map((j) => j.nombre);
const nombresDelMenu = (res) => res.body.menu.map((p) => p.nombre);

describe('la respuesta', () => {
    test('sin sesión responde 200 con juegos y menú, con la forma de la landing', async () => {
        await crearJuego({
            nombre: 'Pandemic 218',
            tiempo_partida: 60,
            tiempo_partida_min: 45,
            dificultad: 'Medio-difícil',
            edad_minima: 8,
            descripcion: 'Salven al mundo.',
            imagen: '/img/pandemic.webp',
            categorias: [generoB.id, generoA.id]
        });
        await crearProducto({
            nombre: 'Pizza 218',
            precio: 50,
            descripcion: 'Con queso',
            categorias: [comidas.id]
        });

        const res = await anonimo.get('/publico/catalogo');
        expect(res.status).toBe(200);
        expect(res.headers['content-type']).toMatch(/json/);

        const juego = res.body.juegos.find((j) => j.nombre === 'Pandemic 218');
        expect(juego).toEqual({
            nombre: 'Pandemic 218',
            imagen: '/img/pandemic.webp',
            jugadores_min: 2,
            jugadores_max: 4,
            tiempo_min: 45,
            tiempo_max: 60,
            dificultad: 'MEDIO_DIFICIL',
            edad_minima: 8,
            // Los géneros salen por orden alfabético, no por el orden en que se asignaron
            generos: ['Cooperativo 218', 'Estrategia 218'],
            enlace: null,
            descripcion: 'Salven al mundo.'
        });
        expect(res.body.menu.find((p) => p.nombre === 'Pizza 218')).toEqual({
            categoria: 'Comidas 218',
            nombre: 'Pizza 218',
            descripcion: 'Con queso',
            // El precio llega como texto con dos decimales, igual que el resto de la API
            precio: '50.00',
            disponible: true
        });
    });

    test.each([
        ['https://example.org/reglas', 'https://example.org/reglas'],
        ['http://example.org/', 'http://example.org/'],
        ['javascript:alert(1)', null],
        ['https://', null],
        ['/relativo', null]
    ])('filtra el enlace almacenado %s (#58)', async (enlace, esperado) => {
        const juego = await crearJuego({ nombre: 'Reglas ' + enlace });
        await Juego.update({ enlace }, { where: { id: juego.id } });
        const res = await pedir();
        expect(res.body.juegos.find((j) => j.nombre === juego.nombre).enlace).toBe(esperado);
    });

    test('los campos que la landing no necesita no salen: se compara la lista exacta de claves', async () => {
        await crearJuego({ nombre: 'Claves 218' });
        await crearProducto({ nombre: 'Claves producto 218' });
        const res = await pedir();
        const juego = res.body.juegos.find((j) => j.nombre === 'Claves 218');
        const item = res.body.menu.find((p) => p.nombre === 'Claves producto 218');

        expect(Object.keys(res.body).sort()).toEqual(['juegos', 'menu']);
        expect(Object.keys(juego).sort()).toEqual(
            [
                'enlace',
                'descripcion',
                'dificultad',
                'edad_minima',
                'generos',
                'imagen',
                'jugadores_max',
                'jugadores_min',
                'nombre',
                'tiempo_max',
                'tiempo_min'
            ].sort()
        );
        expect(Object.keys(item).sort()).toEqual(['categoria', 'descripcion', 'disponible', 'nombre', 'precio']);

        // Y, por si alguien agrega un campo a la lista, nada interno aparece en ningún lugar del texto
        const texto = JSON.stringify(res.body);
        for (const interno of ['tamano', 'precio_prestamo', 'activado', 'zona', 'createdAt', 'deletedAt', '"id"']) {
            expect(texto).not.toContain(interno);
        }
    });

    test('los juegos salen por nombre y el menú por categoría y nombre', async () => {
        await crearJuego({ nombre: 'Zzz orden 218' });
        await crearJuego({ nombre: 'Aaa orden 218' });
        await crearProducto({ nombre: 'Té 218', categorias: [bebidas.id] });
        await crearProducto({ nombre: 'Agua 218', categorias: [bebidas.id] });
        await crearProducto({ nombre: 'Sopa 218', categorias: [comidas.id] });
        await crearProducto({ nombre: 'Sin categoría 218' });
        const res = await pedir();

        const juegos = nombresDeJuegos(res);
        expect(juegos.indexOf('Aaa orden 218')).toBeLessThan(juegos.indexOf('Zzz orden 218'));
        expect(juegos).toEqual([...juegos].sort((a, b) => a.localeCompare(b, 'es', { sensitivity: 'base' })));

        const propios = ['Té 218', 'Agua 218', 'Sopa 218', 'Sin categoría 218'];
        const menu = res.body.menu.filter((p) => propios.includes(p.nombre));
        expect(menu.map((p) => `${p.categoria}/${p.nombre}`)).toEqual([
            'Bebidas 218/Agua 218',
            'Bebidas 218/Té 218',
            'Comidas 218/Sopa 218',
            'null/Sin categoría 218'
        ]);
    });
});

describe('qué entra al catálogo', () => {
    test('un juego o un producto desactivado no aparece, y vuelve a aparecer al activarlo', async () => {
        const juego = await crearJuego({ nombre: 'Desactivable 218' });
        const producto = await crearProducto({ nombre: 'Desactivable producto 218' });
        expect(nombresDeJuegos(await pedir())).toContain('Desactivable 218');

        await Juego.update({ activado: false }, { where: { id: juego.id } });
        await Producto.update({ activado: false }, { where: { id: producto.id } });
        const oculto = await pedir();
        expect(nombresDeJuegos(oculto)).not.toContain('Desactivable 218');
        expect(nombresDelMenu(oculto)).not.toContain('Desactivable producto 218');

        await Juego.update({ activado: true }, { where: { id: juego.id } });
        expect(nombresDeJuegos(await pedir())).toContain('Desactivable 218');
    });

    test('un juego o un producto borrado no aparece', async () => {
        const juego = await crearJuego({ nombre: 'Borrado 218' });
        const producto = await crearProducto({ nombre: 'Borrado producto 218' });
        await Juego.destroy({ where: { id: juego.id } });
        await Producto.destroy({ where: { id: producto.id } });

        const res = await pedir();
        expect(nombresDeJuegos(res)).not.toContain('Borrado 218');
        expect(nombresDelMenu(res)).not.toContain('Borrado producto 218');
    });

    test('los datos por confirmar salen como null y no rompen la respuesta', async () => {
        await crearJuego({ nombre: 'Incompleto 218' });
        const juego = (await pedir()).body.juegos.find((j) => j.nombre === 'Incompleto 218');
        expect(juego).toMatchObject({
            dificultad: null,
            edad_minima: null,
            tiempo_min: null,
            descripcion: null,
            imagen: null,
            generos: []
        });
    });
});

describe('qué método responde', () => {
    test('HEAD responde sin cuerpo y GET responde datos', async () => {
        expect((await request(app).head(RUTA)).status).toBe(200);
        expect((await pedir()).status).toBe(200);
    });

    test.each(['post', 'put', 'patch', 'delete'])('%s no responde datos', async (metodo) => {
        const res = await request(app)[metodo](RUTA).send({});
        expect(res.status).toBe(404);
        expect(res.body.juegos).toBeUndefined();
        expect(res.body.menu).toBeUndefined();
    });
});

describe('caché', () => {
    test('trae Cache-Control público de 5 minutos y ETag', async () => {
        const res = await pedir();
        expect(res.headers['cache-control']).toBe(`public, max-age=${LIMITES.SEGUNDOS_DE_CACHE}`);
        expect(LIMITES.SEGUNDOS_DE_CACHE).toBe(300);
        expect(res.headers.etag).toBeTruthy();
    });

    test('con If-None-Match igual responde 304 sin cuerpo; si el catálogo cambia, 200 con otro ETag', async () => {
        const primera = await pedir();
        const igual = await pedir().set('If-None-Match', primera.headers.etag);
        expect(igual.status).toBe(304);
        expect(igual.text).toBe('');

        await crearJuego({ nombre: 'Cambia el ETag 218' });
        const cambiada = await pedir().set('If-None-Match', primera.headers.etag);
        expect(cambiada.status).toBe(200);
        expect(cambiada.headers.etag).not.toBe(primera.headers.etag);
    });

    test('la ruta de puntos sigue con no-store y sin caché pública', async () => {
        const res = await request(app)
            .post('/api/v1/publico/puntos')
            .set('X-Forwarded-For', '203.0.113.77')
            .send({ telefono: '71234567' });
        expect(res.status).toBe(200);
        expect(res.headers['cache-control']).toBe('no-store');
        expect(res.headers['referrer-policy']).toBe('no-referrer');
    });
});

describe('CORS', () => {
    test('el origen de la landing recibe Access-Control-Allow-Origin, sin credenciales y con Vary: Origin', async () => {
        const res = await pedir().set('Origin', LANDING);
        expect(res.headers['access-control-allow-origin']).toBe(LANDING);
        expect(res.headers['access-control-allow-credentials']).toBeUndefined();
        expect(res.headers.vary).toMatch(/Origin/i);
        // helmet manda same-origin en el resto de la API; aquí se abre a propósito
        expect(res.headers['cross-origin-resource-policy']).toBe('cross-origin');
    });

    test('otro origen no recibe cabeceras CORS (el navegador bloquea la lectura)', async () => {
        for (const origen of ['https://sitio-malo.example', 'http://landing.example', 'null']) {
            const res = await pedir().set('Origin', origen);
            expect(res.headers['access-control-allow-origin']).toBeUndefined();
        }
    });

    test('sin cabecera Origin (curl, la misma API) tampoco', async () => {
        expect((await pedir()).headers['access-control-allow-origin']).toBeUndefined();
    });

    test('el origen de la landing NO recibe CORS en el resto de la API', async () => {
        const rutas = ['/api/v1/juegos', '/api/v1/productos', '/api/v1/auth/login'];
        for (const ruta of rutas) {
            const res = await request(app).get(ruta).set('Origin', LANDING);
            expect(res.headers['access-control-allow-origin']).toBeUndefined();
        }
        const puntos = await request(app)
            .post('/api/v1/publico/puntos')
            .set('X-Forwarded-For', '203.0.113.78')
            .set('Origin', LANDING)
            .send({ telefono: '71234567' });
        expect(puntos.headers['access-control-allow-origin']).toBeUndefined();
    });
});

describe('límite de consultas', () => {
    test(`la consulta ${LIMITES.MAX_POR_IP + 1} del minuto desde una IP da 429 con Retry-After, y otra IP no se afecta`, async () => {
        for (let i = 0; i < LIMITES.MAX_POR_IP; i++) {
            expect((await pedir('198.51.100.9')).status).toBe(200);
        }
        const res = await pedir('198.51.100.9').set('Origin', LANDING);
        expect(res.status).toBe(429);
        expect(res.body.codigo).toBe('DEMASIADAS_CONSULTAS');
        expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
        // El error nunca se guarda en caché, y el navegador de la landing puede leerlo (lleva CORS)
        expect(res.headers['cache-control']).toBe('no-store');
        expect(res.headers['access-control-allow-origin']).toBe(LANDING);

        expect((await pedir('198.51.100.10')).status).toBe(200);
    });
});
