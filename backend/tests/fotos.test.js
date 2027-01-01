const fs = require('fs');
const path = require('path');
const os = require('os');
const request = require('supertest');
const carpeta = fs.mkdtempSync(path.join(os.tmpdir(), 'drg-fotos-'));
process.env.FOTOS_DIR = carpeta;
const { app, anonimo, comoRol } = require('./soporte/api');
const { tamano } = require('./soporte/datos');
afterAll(() => fs.rmSync(carpeta, { recursive: true, force: true }));
const subir = async (contenido, estado) =>
    (await comoRol('ADMIN')).post('/fotos').attach('foto', contenido, 'otra.jpg').expect(estado);
test.each([
    ['png', '89504e470d0a1a0a'],
    ['jpg', 'ffd8ff'],
    ['webp', '52494646000000005745425056503820']
])('publica %s según la firma (#463)', async (ext, firma) => {
    const contenido = Buffer.from(firma, 'hex');
    const {
        body: { imagen }
    } = await subir(contenido, 201);
    expect(imagen).toMatch(/^\/fotos\/[a-f0-9-]{36}\.(png|jpg|webp)$/);
    expect(imagen.endsWith('.' + ext)).toBe(true);
    await request(app)
        .get(imagen)
        .expect(200)
        .expect('Cache-Control', /immutable/)
        .expect(contenido);
});
test('exige exactamente un archivo en el campo foto (#463)', async () => {
    const admin = await comoRol('ADMIN');
    const jpg = Buffer.from('ffd8ff', 'hex');
    await admin.post('/fotos').expect(400);
    await admin.post('/fotos').attach('otro', jpg, 'foto.jpg').expect(400);
    await admin.post('/fotos').attach('foto', jpg, 'a.jpg').attach('foto', jpg, 'b.jpg').expect(400);
});

test('rechaza otro contenido aunque se llame jpg', async () => {
    expect((await subir(Buffer.from('texto'), 400)).body.message).toMatch(/JPG/);
});
test('limita a 2 MB', async () => {
    expect((await subir(Buffer.alloc(2097153), 413)).body.message).toMatch(/2 MB/);
    const justo = Buffer.alloc(2097152);
    justo.write('ffd8ff', 'hex');
    await subir(justo, 201);
});
test('exige sesión y permiso antes de procesar', async () => {
    await anonimo.post('/fotos').expect(401);
    await (await comoRol('MESERO')).post('/fotos').attach('incorrecto', Buffer.from('x'), 'x.jpg').expect(403);
});

test('productos y juegos conservan solo la ruta y cambiarla no borra el archivo anterior (#463)', async () => {
    const admin = await comoRol('ADMIN');
    const primera = (await subir(Buffer.from('ffd8ff', 'hex'), 201)).body.imagen;
    const segunda = (await subir(Buffer.from('89504e470d0a1a0a', 'hex'), 201)).body.imagen;
    const producto = { nombre: 'Producto 463', precio: 10, zona: 'COCINA' };
    const juego = {
        nombre: 'Juego 463',
        tamano_id: (await tamano('Grande')).id,
        jugadores_min: 2,
        jugadores_max: 4,
        tiempo_partida: 30
    };
    for (const [ruta, datos] of [
        ['/productos', producto],
        ['/juegos', juego]
    ]) {
        const { body } = await admin
            .post(ruta)
            .send({ ...datos, imagen: primera })
            .expect(201);
        expect(body.imagen).toBe(primera);
        await admin
            .put(ruta + '/' + body.id)
            .send({ imagen: segunda })
            .expect(200);
        const lista = await (await comoRol('CAJERO')).get(ruta).expect(200);
        expect(lista.body.find((item) => item.id === body.id).imagen).toBe(segunda);
    }
    const { body } = await anonimo.get('/publico/catalogo').expect(200);
    expect(body.juegos.find((item) => item.nombre === juego.nombre).imagen).toBe(segunda);
    await request(app).get(primera).expect(200);
});
