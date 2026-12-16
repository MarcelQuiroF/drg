const { randomUUID } = require('node:crypto');
const { comoRol, anonimo } = require('../soporte/api');
const { producto, mesaLibre } = require('../soporte/datos');

let admin;
let cafe;
let ruta;

beforeAll(async () => {
    admin = await comoRol('ADMIN');
    cafe = await producto('Cappuccino');
    ruta = `/productos/${cafe.id}/disponibilidad`;
});

test.each(['CAJERO', 'MESERO'])('%s no puede marcar agotado', async (rol) => {
    const cliente = await comoRol(rol);
    expect((await cliente.put(ruta).send({ disponible: false })).status).toBe(403);
});

test('exige un booleano y un producto existente', async () => {
    for (const datos of [{}, { disponible: 'false' }, { disponible: 0 }, { disponible: null }]) {
        expect((await admin.put(ruta).send(datos)).status).toBe(400);
    }
    expect((await admin.put('/productos/2147483647/disponibilidad').send({ disponible: true })).status).toBe(404);
});

test('el ADMIN marca y repone sin anular el producto ni ocultarlo del menú', async () => {
    const orden = await admin.post('/ordenes').send({ mesa_id: (await mesaLibre()).id });
    const ordenId = orden.body.orden.id;
    const linea = { producto_id: cafe.id, cantidad: 1 };
    const agregar = () => admin.post('/ordenes-productos').send({ orden_id: ordenId, ...linea });
    const inicial = await agregar();
    expect(inicial.status).toBe(201);
    for (const disponible of [false, false, true]) {
        const res = await admin.put(ruta).send({ disponible });
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ estado: disponible, activado: true });
        const catalogo = await anonimo.get('/publico/catalogo');
        expect(catalogo.body.menu.find((p) => p.nombre === cafe.nombre)).toMatchObject({ disponible });
        expect((await agregar()).status).toBe(disponible ? 201 : 409);
        if (!disponible) {
            const pedido = await admin
                .post(`/ordenes/${ordenId}/pedidos`)
                .send({ clave: randomUUID(), lineas: [linea] });
            expect(pedido.status).toBe(409);
            expect((await admin.put(`/ordenes-productos/${inicial.body.id}`).send({ cantidad: 2 })).status).toBe(409);
        }
    }
});
