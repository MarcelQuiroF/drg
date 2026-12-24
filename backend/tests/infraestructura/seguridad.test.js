'use strict';

// CORS y cabeceras de seguridad (#179, S-2 del ADR-010). La API no acepta otros orígenes que los
// configurados, todas las respuestas llevan cabeceras de seguridad, y el frontend sigue cumpliendo la CSP
// (sin scripts ni manejadores inline y sin CDN que la política no liste).
const fs = require('fs');
const path = require('path');
const express = require('express');
const request = require('supertest');
const app = require('../../src/app');
const { crearCors, leerOrigenesPermitidos } = require('../../src/config/cors');
const { directivas } = require('../../src/config/seguridad');
const { validarEntorno } = require('../../src/config/env');

describe('leerOrigenesPermitidos()', () => {
    test('sin CORS_ORIGINS solo permite localhost y 127.0.0.1 en el puerto de la app', () => {
        expect(leerOrigenesPermitidos({ PORT: '4000' })).toEqual(['http://localhost:4000', 'http://127.0.0.1:4000']);
        expect(leerOrigenesPermitidos({})).toEqual(['http://localhost:3000', 'http://127.0.0.1:3000']);
    });

    test('una variable vacía o con solo espacios se trata como no configurada', () => {
        expect(leerOrigenesPermitidos({ CORS_ORIGINS: ' , ' })).toEqual([
            'http://localhost:3000',
            'http://127.0.0.1:3000'
        ]);
    });

    test('lee varios orígenes separados por comas, sin espacios ni barra final ni repetidos', () => {
        const env = { CORS_ORIGINS: ' https://mesadragon.example/ , http://localhost:5173,https://mesadragon.example' };
        expect(leerOrigenesPermitidos(env)).toEqual(['https://mesadragon.example', 'http://localhost:5173']);
    });

    test.each(['*', 'mesadragon.example', 'https://mesadragon.example/api', 'ftp://mesadragon.example', 'https://'])(
        'rechaza %p',
        (valor) => {
            expect(() => leerOrigenesPermitidos({ CORS_ORIGINS: valor })).toThrow(/CORS_ORIGINS/);
        }
    );

    test('validarEntorno() detiene el arranque si CORS_ORIGINS es inválida', () => {
        const antes = { ...process.env };
        Object.assign(process.env, { DATABASE_URL: 'postgres://x', JWT_SECRET: 'x'.repeat(32), CORS_ORIGINS: '*' });
        try {
            expect(() => validarEntorno()).toThrow(/CORS_ORIGINS/);
        } finally {
            for (const nombre of ['DATABASE_URL', 'JWT_SECRET', 'CORS_ORIGINS']) {
                if (antes[nombre] === undefined) delete process.env[nombre];
                else process.env[nombre] = antes[nombre];
            }
        }
    });
});

describe('CORS', () => {
    const servidorDePrueba = (env) => {
        const mini = express();
        mini.use(crearCors(env));
        mini.get('/dato', (req, res) => res.json({ ok: true }));
        return mini;
    };
    const env = { CORS_ORIGINS: 'https://mesadragon.example' };

    test('un origen configurado recibe Access-Control-Allow-Origin', async () => {
        const res = await request(servidorDePrueba(env)).get('/dato').set('Origin', 'https://mesadragon.example');
        expect(res.headers['access-control-allow-origin']).toBe('https://mesadragon.example');
    });

    test('otro origen no recibe cabeceras CORS (el navegador bloquea la respuesta)', async () => {
        for (const origen of ['https://sitio-malo.example', 'http://mesadragon.example', 'null']) {
            const res = await request(servidorDePrueba(env)).get('/dato').set('Origin', origen);
            expect(res.headers['access-control-allow-origin']).toBeUndefined();
        }
    });

    test('la comprobación previa (OPTIONS) de un origen no permitido tampoco recibe cabeceras CORS', async () => {
        const res = await request(servidorDePrueba(env))
            .options('/dato')
            .set('Origin', 'https://sitio-malo.example')
            .set('Access-Control-Request-Method', 'POST');
        expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });

    test('una petición sin Origin (curl, la propia web, las pruebas) sigue funcionando', async () => {
        const res = await request(servidorDePrueba(env)).get('/dato');
        expect(res.status).toBe(200);
    });

    test('en la app real, con la configuración por defecto, solo se acepta el origen local', async () => {
        const [local] = leerOrigenesPermitidos();
        const permitido = await request(app).get('/api/v1/no-existe').set('Origin', local);
        expect(permitido.headers['access-control-allow-origin']).toBe(local);
        const otro = await request(app).get('/api/v1/no-existe').set('Origin', 'https://sitio-malo.example');
        expect(otro.headers['access-control-allow-origin']).toBeUndefined();
    });
});

describe('cabeceras de seguridad', () => {
    test('los scripts solo salen del propio origen, sin ningún CDN (#194)', () => {
        expect(directivas.scriptSrc).toEqual(["'self'"]);
    });

    test('la caja solo admite estilos, fuentes, manifiesto y workers propios', () => {
        for (const clave of ['styleSrc', 'fontSrc', 'workerSrc', 'manifestSrc']) {
            expect(directivas[clave]).toEqual(["'self'"]);
        }
    });

    test.each([
        '/vendor/fontawesome/css/all.min.css',
        '/vendor/fontawesome/webfonts/fa-solid-900.woff2',
        '/vendor/poppins/latin-400.css',
        '/vendor/poppins/files/poppins-latin-400-normal.woff2',
        '/vendor/chartjs/chart.umd.min.js'
    ])('sirve el recurso de caja %s desde el propio origen', async (ruta) => {
        await request(app).get(ruta).expect(200);
    });

    const rutas = [
        ['la caja', '/html/index.html'],
        ['el worker de caja', '/html/sw.js'],
        ['el manifiesto de caja', '/html/caja.webmanifest'],
        ['la página de inicio', '/'],
        ['un archivo estático', '/html/login.html'],
        ['la API sin sesión (401)', '/api/v1/ordenes'],
        ['una ruta que no existe (404)', '/api/v1/no-existe']
    ];

    test.each(rutas)('%s lleva CSP, nosniff y no se puede meter en un marco', async (_nombre, ruta) => {
        const res = await request(app).get(ruta);
        const csp = res.headers['content-security-policy'];
        expect(csp).toContain("default-src 'self'");
        expect(csp).toContain("frame-ancestors 'none'");
        expect(csp).toContain("object-src 'none'");
        expect(csp).toContain("script-src-attr 'none'");
        expect(res.headers['x-content-type-options']).toBe('nosniff');
        expect(res.headers['referrer-policy']).toBeDefined();
        expect(res.headers['x-powered-by']).toBeUndefined();
    });

    test('la CSP no fuerza HTTPS (el local puede servirse por HTTP) ni deja scripts inline', async () => {
        const csp = (await request(app).get('/')).headers['content-security-policy'];
        expect(csp).not.toContain('upgrade-insecure-requests');
        const scripts = csp.split(';').find((d) => d.trim().startsWith('script-src '));
        expect(scripts).not.toContain('unsafe-inline');
        expect(scripts).not.toContain('unsafe-eval');
    });

    test('HSTS no lo manda la app (lo manda Nginx, que es quien termina el HTTPS)', async () => {
        const res = await request(app).get('/');
        expect(res.headers['strict-transport-security']).toBeUndefined();
    });

    test('la ruta pública conserva su Cache-Control y su Referrer-Policy, y suma las de seguridad', async () => {
        const res = await request(app)
            .post('/api/v1/publico/puntos')
            .set('Content-Type', 'application/json')
            .send({ telefono: '70000000' });
        expect(res.headers['cache-control']).toBe('no-store');
        expect(res.headers['referrer-policy']).toBe('no-referrer');
        expect(res.headers['x-content-type-options']).toBe('nosniff');
        expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    });

    test('trust proxy sigue limitado a loopback (el límite de la consulta pública depende de eso)', () => {
        expect(app.get('trust proxy')).toBe('loopback');
    });
});

// El frontend tiene que cumplir la política que se manda: si alguien agrega un <script> inline, un
// onclick="…" o un CDN nuevo en un HTML, el navegador lo bloquearía y esta prueba avisa antes.
describe('el frontend cumple la CSP', () => {
    const frontend = path.join(__dirname, '..', '..', '..', 'frontend');
    const archivos = (carpeta, extension) =>
        fs
            .readdirSync(path.join(frontend, carpeta), { recursive: true })
            .filter((nombre) => nombre.endsWith(extension))
            .map((nombre) => path.join(frontend, carpeta, nombre));
    const htmls = archivos('html', '.html');
    const scripts = archivos('js', '.js');
    const hojas = archivos('css', '.css');

    test('hay archivos que revisar', () => {
        expect(htmls.length).toBeGreaterThan(0);
        expect(scripts.length).toBeGreaterThan(0);
    });

    test('ningún HTML tiene <script> sin src', () => {
        for (const archivo of htmls) {
            const sinSrc = fs.readFileSync(archivo, 'utf8').match(/<script(?![^>]*\bsrc=)[^>]*>/g);
            expect(sinSrc).toBeNull();
        }
    });

    test('ni los HTML ni los JS usan manejadores inline (onclick="…")', () => {
        const manejador = /\son[a-z]+\s*=\s*\\?["']/;
        for (const archivo of [...htmls, ...scripts]) {
            const lineas = fs.readFileSync(archivo, 'utf8').split('\n');
            const mala = lineas.find((l) => manejador.test(l) && !l.trim().startsWith('//'));
            expect({ archivo: path.relative(frontend, archivo), linea: mala }).toEqual({
                archivo: path.relative(frontend, archivo),
                linea: undefined
            });
        }
    });

    test('todo CDN de los HTML y CSS está en la política', () => {
        const permitidos = [...directivas.scriptSrc, ...directivas.styleSrc, ...directivas.fontSrc].filter((fuente) =>
            fuente.startsWith('https://')
        );
        for (const archivo of [...htmls, ...hojas]) {
            const texto = fs.readFileSync(archivo, 'utf8');
            const cargados = [
                ...texto.matchAll(/(?:src|href)=["'](https?:\/\/[^"']+)|@import url\(['"](https?:\/\/[^'")]+)/g)
            ];
            for (const [, enHtml, enCss] of cargados) {
                const origen = new URL(enHtml || enCss).origin;
                expect({
                    archivo: path.relative(frontend, archivo),
                    origen,
                    permitido: permitidos.includes(origen)
                }).toEqual({
                    archivo: path.relative(frontend, archivo),
                    origen,
                    permitido: true
                });
            }
        }
    });
});

describe('LANDING_ORIGINS (#218)', () => {
    const { leerOrigenesLanding, crearCorsLanding } = require('../../src/config/cors');

    test('sin la variable no se acepta ningún origen (sin valores por defecto de desarrollo)', () => {
        expect(leerOrigenesLanding({})).toEqual([]);
        expect(leerOrigenesLanding({ LANDING_ORIGINS: ' , ' })).toEqual([]);
    });

    test('lee una lista, quita la barra final y los repetidos', () => {
        expect(
            leerOrigenesLanding({
                LANDING_ORIGINS: 'https://mesadragon.example/, https://a.pages.dev,https://a.pages.dev'
            })
        ).toEqual(['https://mesadragon.example', 'https://a.pages.dev']);
    });

    test.each(['*', 'mesadragon.example', 'https://mesadragon.example/api', 'ftp://mesadragon.example'])(
        'rechaza "%s" y el mensaje nombra la variable',
        (valor) => {
            expect(() => leerOrigenesLanding({ LANDING_ORIGINS: valor })).toThrow(/LANDING_ORIGINS/);
        }
    );

    test('validarEntorno() detiene el arranque si LANDING_ORIGINS es inválida', () => {
        const antes = { ...process.env };
        Object.assign(process.env, { DATABASE_URL: 'postgres://x', JWT_SECRET: 'x'.repeat(32), LANDING_ORIGINS: '*' });
        try {
            expect(() => validarEntorno()).toThrow(/LANDING_ORIGINS/);
        } finally {
            for (const nombre of ['DATABASE_URL', 'JWT_SECRET', 'LANDING_ORIGINS']) {
                if (antes[nombre] === undefined) delete process.env[nombre];
                else process.env[nombre] = antes[nombre];
            }
        }
    });

    test('con la lista vacía, ni siquiera el origen "de la landing" recibe cabeceras', async () => {
        const mini = express();
        mini.use(crearCorsLanding({}));
        mini.get('/dato', (req, res) => res.json({ ok: true }));
        const res = await request(mini).get('/dato').set('Origin', 'https://landing.example');
        expect(res.headers['access-control-allow-origin']).toBeUndefined();
    });
});
