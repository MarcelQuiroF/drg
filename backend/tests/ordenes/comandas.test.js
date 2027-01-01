'use strict';

// Comandas de cocina y cafetería (#204, plan de la PWA del personal §4 y §10): GET /comandas por
// zona y sin precios, POST /comandas/:id/preparar y POST /comandas/:id/entregar con precondición.
// Casos T7 del análisis y #33 (qué aparece en la lista).
const { comoRol, cobrarEnEfectivo } = require('../soporte/api');
const { producto, mesaLibre, fecharOrden } = require('../soporte/datos');
const { ContenedorProducto, Producto, sequelize } = require('../../src/models');

let mesero;
let cajero;
let admin;
let cocina;
let otroCocinero;
let cafeteria;

beforeAll(async () => {
    mesero = await comoRol('MESERO');
    cajero = await comoRol('CAJERO');
    admin = await comoRol('ADMIN');
    cocina = await comoRol('COCINA');
    otroCocinero = await comoRol('COCINA');
    cafeteria = await comoRol('CAFETERIA');
});

const SANDWICH = 'Sandwich de Pollo'; // COCINA
const CAPPUCCINO = 'Cappuccino'; // CAFETERIA

async function abrirOrden() {
    const mesa = await mesaLibre();
    const res = await mesero.post('/ordenes').send({ mesa_id: mesa.id });
    expect(res.status).toBe(201);
    return res.body.orden;
}

// Abre una orden en una mesa nueva con un producto y devuelve la orden y la línea. Con `estados`,
// deja los contadores así (la suma tiene que ser la cantidad).
async function pedir(nombre, cantidad = 1, estados = null) {
    const orden = await abrirOrden();
    const p = await producto(nombre);
    const res = await mesero.post('/ordenes-productos').send({ orden_id: orden.id, producto_id: p.id, cantidad });
    expect(res.status).toBe(201);
    if (estados) {
        await ContenedorProducto.update(
            {
                cantidad_recibido: estados.pendiente ?? 0,
                cantidad_preparando: estados.preparando ?? 0,
                cantidad_terminado: estados.listo ?? 0,
                cantidad_enviado: estados.entregado ?? 0
            },
            { where: { id: res.body.id } }
        );
    }
    return { orden, item: res.body };
}

async function contadoresDe(id) {
    const linea = await ContenedorProducto.findByPk(id);
    return {
        cantidad: linea.cantidad,
        pendiente: linea.cantidad_recibido,
        preparando: linea.cantidad_preparando,
        listo: linea.cantidad_terminado,
        entregado: linea.cantidad_enviado
    };
}

const sumaDeEstados = (c) => c.pendiente + c.preparando + c.listo + c.entregado;

async function listar(api, zona) {
    const res = await api.get('/comandas').query(zona ? { zona } : {});
    expect(res.status).toBe(200);
    return res.body;
}

const idsDe = async (api, zona) => (await listar(api, zona)).comandas.map((c) => c.id);

const preparar = (api, id, desde, hacia, cantidad = 1) =>
    api.post(`/comandas/${id}/preparar`).send({ desde, hacia, cantidad });

const entregar = (api, id, cantidad = 1, deshacer) =>
    api.post(`/comandas/${id}/entregar`).send(deshacer === undefined ? { cantidad } : { cantidad, deshacer });

async function cerrarElDia() {
    await sequelize.query('UPDATE jornada SET cerrada_en = now(), cerrada_por = abierta_por WHERE cerrada_en IS NULL');
}
async function reabrirElDia() {
    await sequelize.query(
        `UPDATE jornada SET cerrada_en = NULL, cerrada_por = NULL
         WHERE id = (SELECT id FROM jornada ORDER BY abierta_en DESC LIMIT 1)`
    );
}

describe('C1 · GET /comandas: qué devuelve', () => {
    test('{ dia_abierto, comandas } con la mesa, el producto, los cuatro estados y la hora, sin precios', async () => {
        const { orden, item } = await pedir(SANDWICH, 2);
        await mesero.put(`/ordenes-productos/${item.id}`).send({ comentario: '  sin cebolla ' });

        const res = await mesero.get('/comandas');
        expect(res.status).toBe(200);
        expect(res.headers['cache-control']).toBe('no-cache, private');
        expect(res.body.dia_abierto).toBe(true);
        const comanda = res.body.comandas.find((c) => c.id === item.id);
        expect(comanda).toEqual({
            id: item.id,
            orden_id: orden.id,
            mesa: {
                id: orden.mesa_id,
                nombre: expect.any(String),
                numero: expect.any(Number),
                etiqueta: expect.any(String)
            },
            producto: { id: item.producto_id, nombre: SANDWICH, zona: 'COCINA' },
            comentario: 'sin cebolla',
            cantidad: 2,
            pendiente: 2,
            preparando: 0,
            listo: 0,
            entregado: 0,
            pedido_en: expect.any(String),
            orden_pagada: false
        });
    });

    test.each(['MESERO', 'CAJERO', 'ADMIN', 'COCINA', 'CAFETERIA'])(
        'a %s no le llega ningún precio ni total',
        async (rol) => {
            await pedir(SANDWICH);
            await pedir(CAPPUCCINO);
            const api = await comoRol(rol);
            const texto = JSON.stringify(await listar(api));
            expect(texto).not.toMatch(/precio|total/i); // antes llegaba precio_unitario
        }
    );

    test('de la más antigua a la más nueva', async () => {
        const primera = (await pedir(SANDWICH)).item;
        const segunda = (await pedir(SANDWICH)).item;
        const ids = await idsDe(mesero);
        expect(ids.indexOf(primera.id)).toBeLessThan(ids.indexOf(segunda.id));
    });

    test('una línea ya entregada entera sale de la lista', async () => {
        const { item } = await pedir(CAPPUCCINO, 2, { listo: 1, entregado: 1 });
        expect(await idsDe(mesero)).toContain(item.id);
        expect((await entregar(mesero, item.id, 1)).status).toBe(200);
        expect(await idsDe(mesero)).not.toContain(item.id);
    });
});

describe('C2 · cada zona ve lo suyo', () => {
    test('COCINA recibe solo cocina y CAFETERIA solo cafetería, aunque pidan la otra zona', async () => {
        const { item: sandwich } = await pedir(SANDWICH);
        const { item: cappuccino } = await pedir(CAPPUCCINO);

        for (const zona of [undefined, 'COCINA', 'CAFETERIA']) {
            const deCocina = await idsDe(cocina, zona);
            expect(deCocina).toContain(sandwich.id);
            expect(deCocina).not.toContain(cappuccino.id); // antes, con ?zona=CAFETERIA, la veía

            const deCafeteria = await idsDe(cafeteria, zona);
            expect(deCafeteria).toContain(cappuccino.id);
            expect(deCafeteria).not.toContain(sandwich.id);
        }
        for (const c of (await listar(cocina)).comandas) expect(c.producto.zona).toBe('COCINA');
        for (const c of (await listar(cafeteria)).comandas) expect(c.producto.zona).toBe('CAFETERIA');
    });

    test('el mesero ve las dos zonas y puede filtrar por una', async () => {
        const { item: sandwich } = await pedir(SANDWICH);
        const { item: cappuccino } = await pedir(CAPPUCCINO);
        expect(await idsDe(mesero)).toEqual(expect.arrayContaining([sandwich.id, cappuccino.id]));
        expect(await idsDe(mesero, 'COCINA')).not.toContain(cappuccino.id);
        // Se normaliza como al guardar el producto (#32)
        const deCafeteria = await idsDe(mesero, ' cafetería ');
        expect(deCafeteria).toContain(cappuccino.id);
        expect(deCafeteria).not.toContain(sandwich.id);
    });

    test('una zona que no existe: 400 ZONA_INVALIDA', async () => {
        const res = await mesero.get('/comandas').query({ zona: 'BARRA' });
        expect(res.status).toBe(400);
        expect(res.body.codigo).toBe('ZONA_INVALIDA');
    });
});

describe('C3 · T7 y #33: órdenes cobradas, borradas y productos borrados', () => {
    test('lo que falta entregar de una orden cobrada en el día sigue en la lista, marcado como pagada (⚠ P-34)', async () => {
        const { orden, item } = await pedir(SANDWICH, 2);
        expect((await cobrarEnEfectivo(cajero, orden.id)).status).toBe(201);

        const comanda = (await listar(cocina)).comandas.find((c) => c.id === item.id);
        expect(comanda).toMatchObject({ orden_pagada: true, pendiente: 2 }); // antes desaparecía

        // Se puede preparar y entregar, y entonces sale
        expect((await preparar(cocina, item.id, 'PENDIENTE', 'LISTO', 2)).status).toBe(200);
        expect((await entregar(mesero, item.id, 2)).status).toBe(200);
        expect(await idsDe(cocina)).not.toContain(item.id);
    });

    test('una orden cobrada en un día anterior no aparece', async () => {
        const { orden, item } = await pedir(SANDWICH);
        expect((await cobrarEnEfectivo(cajero, orden.id)).status).toBe(201);
        await fecharOrden(orden.id, '2020-01-01T15:00:00Z');
        expect(await idsDe(cocina)).not.toContain(item.id);
    });

    test('un ítem de una orden borrada no aparece', async () => {
        const { orden, item } = await pedir(SANDWICH);
        expect((await mesero.delete(`/ordenes/${orden.id}`)).status).toBe(200);
        expect(await idsDe(mesero)).not.toContain(item.id);
    });

    test('un producto borrado del catálogo con unidades pendientes sigue, con su nombre y en su zona', async () => {
        const p = await Producto.create({ nombre: 'Se borra', precio: 10, zona: 'CAFETERIA' });
        const orden = await abrirOrden();
        const item = (
            await mesero.post('/ordenes-productos').send({ orden_id: orden.id, producto_id: p.id, cantidad: 1 })
        ).body;
        await p.destroy(); // borrado lógico desde el panel

        const comanda = (await listar(cafeteria)).comandas.find((c) => c.id === item.id);
        expect(comanda.producto).toEqual({ id: p.id, nombre: 'Se borra', zona: 'CAFETERIA' });
        expect(await idsDe(cocina)).not.toContain(item.id);
        expect((await preparar(cafeteria, item.id, 'PENDIENTE', 'LISTO')).status).toBe(200);
        expect((await entregar(mesero, item.id)).status).toBe(200);
        expect(await idsDe(cafeteria)).not.toContain(item.id);
    });
});

describe('C4 · matriz de transiciones', () => {
    const ESTADOS = ['PENDIENTE', 'PREPARANDO', 'LISTO', 'ENTREGADO'];
    const CAMPO = { PENDIENTE: 'pendiente', PREPARANDO: 'preparando', LISTO: 'listo', ENTREGADO: 'entregado' };
    const PERMITIDAS = [
        'PENDIENTE>PREPARANDO',
        'PREPARANDO>LISTO',
        'PENDIENTE>LISTO',
        'PREPARANDO>PENDIENTE',
        'LISTO>PREPARANDO'
    ];
    const PARES = ESTADOS.flatMap((desde) => ESTADOS.map((hacia) => [desde, hacia]));

    test.each(PARES)('preparar de %s a %s', async (desde, hacia) => {
        const { item } = await pedir(SANDWICH, 4, { pendiente: 1, preparando: 1, listo: 1, entregado: 1 });
        const antes = await contadoresDe(item.id);
        const res = await preparar(cocina, item.id, desde, hacia);

        if (PERMITIDAS.includes(`${desde}>${hacia}`)) {
            expect(res.status).toBe(200);
            expect(res.body.comanda[CAMPO[desde]]).toBe(0);
            expect(res.body.comanda[CAMPO[hacia]]).toBe(2);
            expect(sumaDeEstados(res.body.comanda)).toBe(4);
        } else {
            expect(res.status).toBe(400);
            expect(res.body.codigo).toBe('TRANSICION_INVALIDA');
            expect(await contadoresDe(item.id)).toEqual(antes);
        }
    });

    test('entregar mueve de Listo a Entregado, y con deshacer de Entregado a Listo', async () => {
        const { item } = await pedir(CAPPUCCINO, 3, { listo: 2, entregado: 1 });
        let res = await entregar(mesero, item.id, 2);
        expect(res.status).toBe(200);
        expect(res.body.comanda).toMatchObject({ listo: 0, entregado: 3 });

        res = await entregar(mesero, item.id, 1, true);
        expect(res.status).toBe(200);
        expect(res.body.comanda).toMatchObject({ listo: 1, entregado: 2 });

        res = await entregar(mesero, item.id, 1, false);
        expect(res.status).toBe(200);
        expect(res.body.comanda).toMatchObject({ listo: 0, entregado: 3 });
    });

    test('los estados se aceptan en minúsculas', async () => {
        const { item } = await pedir(SANDWICH);
        expect((await preparar(cocina, item.id, 'pendiente', 'preparando')).status).toBe(200);
    });

    test.each([
        ['sin estados', {}],
        ['un estado que no existe', { desde: 'RECIBIDO', hacia: 'PREPARANDO' }],
        ['estados que no son texto', { desde: 1, hacia: ['LISTO'] }]
    ])('preparar con %s: 400 TRANSICION_INVALIDA', async (_caso, cuerpo) => {
        const { item } = await pedir(SANDWICH);
        const res = await cocina.post(`/comandas/${item.id}/preparar`).send({ cantidad: 1, ...cuerpo });
        expect(res.status).toBe(400);
        expect(res.body.codigo).toBe('TRANSICION_INVALIDA');
    });

    test('entregar con un deshacer que no es true ni false: 400 TRANSICION_INVALIDA', async () => {
        const { item } = await pedir(CAPPUCCINO, 1, { listo: 1 });
        const res = await mesero.post(`/comandas/${item.id}/entregar`).send({ cantidad: 1, deshacer: 'si' });
        expect(res.status).toBe(400);
        expect(res.body.codigo).toBe('TRANSICION_INVALIDA');
    });

    test.each([undefined, 0, -1, 1.5, '1', null, 2_147_483_648])(
        'una cantidad %p: 400 CANTIDAD_INVALIDA y no se mueve nada',
        async (cantidad) => {
            const { item } = await pedir(SANDWICH, 2, { pendiente: 1, listo: 1 });
            const antes = await contadoresDe(item.id);
            const prep = await cocina
                .post(`/comandas/${item.id}/preparar`)
                .send({ desde: 'PENDIENTE', hacia: 'PREPARANDO', cantidad });
            expect(prep.status).toBe(400);
            expect(prep.body.codigo).toBe('CANTIDAD_INVALIDA');
            const entr = await mesero.post(`/comandas/${item.id}/entregar`).send({ cantidad });
            expect(entr.status).toBe(400);
            expect(entr.body.codigo).toBe('CANTIDAD_INVALIDA');
            expect(await contadoresDe(item.id)).toEqual(antes);
        }
    );
});

describe('C5 · quién mueve qué', () => {
    test('el mesero y el cajero no preparan: 403 con el permiso', async () => {
        const { item } = await pedir(SANDWICH);
        for (const api of [mesero, cajero]) {
            const res = await preparar(api, item.id, 'PENDIENTE', 'PREPARANDO');
            expect(res.status).toBe(403);
            expect(res.body.permiso).toBe('comandas.preparar');
        }
        expect((await contadoresDe(item.id)).pendiente).toBe(1);
    });

    test('cocina y cafetería entregan lo de su zona, y el mesero deja de verlo por entregar (#423)', async () => {
        for (const [api, nombre] of [
            [cocina, SANDWICH],
            [cafeteria, CAPPUCCINO]
        ]) {
            const { item } = await pedir(nombre, 2, { listo: 2 });
            let res = await entregar(api, item.id, 1);
            expect(res.status).toBe(200);
            expect(res.body.comanda).toMatchObject({ listo: 1, entregado: 1 });
            expect(JSON.stringify(res.body)).not.toMatch(/precio|total/i);

            expect((await entregar(api, item.id, 1)).status).toBe(200);
            expect(await idsDe(api)).not.toContain(item.id);
            expect(await idsDe(mesero)).not.toContain(item.id);

            // Un toque equivocado se deshace, y vuelve a la lista de los dos
            res = await entregar(api, item.id, 2, true);
            expect(res.status).toBe(200);
            expect(res.body.comanda).toMatchObject({ listo: 2, entregado: 0 });
            expect(await idsDe(api)).toContain(item.id);
            expect(await idsDe(mesero)).toContain(item.id);
        }
    });

    test('nadie entrega ni deshace lo de la otra zona: 403 ZONA_AJENA y no se mueve nada (#423)', async () => {
        for (const [api, nombre, zona] of [
            [cocina, CAPPUCCINO, 'CAFETERIA'],
            [cafeteria, SANDWICH, 'COCINA']
        ]) {
            const { item } = await pedir(nombre, 2, { listo: 1, entregado: 1 });
            // Con más unidades de las que hay responde lo mismo: no se le cuentan los contadores de la otra zona
            for (const [cantidad, deshacer] of [
                [1, false],
                [1, true],
                [5, false]
            ]) {
                const res = await entregar(api, item.id, cantidad, deshacer);
                expect(res.status).toBe(403);
                expect(res.body).toMatchObject({ codigo: 'ZONA_AJENA', zona });
                expect(res.body.comanda).toBeUndefined();
            }
            expect(await contadoresDe(item.id)).toMatchObject({ listo: 1, entregado: 1 });
        }
    });

    test('cocina no prepara lo de cafetería ni cafetería lo de cocina: 403 ZONA_AJENA y no se mueve nada', async () => {
        const { item: sandwich } = await pedir(SANDWICH);
        const { item: cappuccino } = await pedir(CAPPUCCINO);

        let res = await preparar(cocina, cappuccino.id, 'PENDIENTE', 'LISTO');
        expect(res.status).toBe(403);
        expect(res.body).toMatchObject({ codigo: 'ZONA_AJENA', zona: 'CAFETERIA' });

        res = await preparar(cafeteria, sandwich.id, 'PENDIENTE', 'LISTO');
        expect(res.status).toBe(403);
        expect(res.body).toMatchObject({ codigo: 'ZONA_AJENA', zona: 'COCINA' });

        expect((await contadoresDe(cappuccino.id)).pendiente).toBe(1);
        expect((await contadoresDe(sandwich.id)).pendiente).toBe(1);
    });

    test('el ADMIN prepara las dos zonas y entrega', async () => {
        for (const nombre of [SANDWICH, CAPPUCCINO]) {
            const { item } = await pedir(nombre);
            expect((await preparar(admin, item.id, 'PENDIENTE', 'LISTO')).status).toBe(200);
            expect((await entregar(admin, item.id)).status).toBe(200);
        }
    });

    test('el cajero entrega lo de cualquier zona', async () => {
        for (const nombre of [SANDWICH, CAPPUCCINO]) {
            const { item } = await pedir(nombre, 1, { listo: 1 });
            expect((await entregar(cajero, item.id)).status).toBe(200);
        }
    });
});

describe('C6 · precondición: desde dónde y cuántas', () => {
    test('mover más unidades de las que hay en el estado de origen: 409 COMANDA_CAMBIO con los contadores', async () => {
        const { item } = await pedir(SANDWICH, 3, { pendiente: 2, preparando: 1 });
        const res = await preparar(cocina, item.id, 'PENDIENTE', 'PREPARANDO', 3);
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({
            codigo: 'COMANDA_CAMBIO',
            comanda: { cantidad: 3, pendiente: 2, preparando: 1, listo: 0, entregado: 0 }
        });
        expect(await contadoresDe(item.id)).toMatchObject({ pendiente: 2, preparando: 1 });
    });

    test('entregar lo que no está listo: 409 COMANDA_CAMBIO', async () => {
        const { item } = await pedir(SANDWICH, 1);
        const res = await entregar(mesero, item.id);
        expect(res.status).toBe(409);
        expect(res.body.codigo).toBe('COMANDA_CAMBIO');
        const deshacer = await entregar(mesero, item.id, 1, true);
        expect(deshacer.status).toBe(409);
        expect(await contadoresDe(item.id)).toMatchObject({ pendiente: 1, entregado: 0 });
    });
});

describe('C7 · concurrencia (#124, #204)', () => {
    // Tiene que fallar sin la precondición (la cuarta petición dejaría Pendiente en -1) y sin el
    // bloqueo de la orden (las seis leerían 3 pendientes y se perderían movimientos)
    test('dos cocineros mueven las mismas unidades a la vez: solo se mueven las que había', async () => {
        for (let vuelta = 0; vuelta < 3; vuelta++) {
            const { item } = await pedir(SANDWICH, 3);
            const respuestas = await Promise.all(
                Array.from({ length: 6 }, (_, i) =>
                    preparar(i % 2 === 0 ? cocina : otroCocinero, item.id, 'PENDIENTE', 'PREPARANDO')
                )
            );
            const estados = respuestas.map((r) => r.status).sort();
            expect(estados).toEqual([200, 200, 200, 409, 409, 409]);
            for (const r of respuestas.filter((x) => x.status === 409)) expect(r.body.codigo).toBe('COMANDA_CAMBIO');

            const final = await contadoresDe(item.id);
            expect(final).toMatchObject({ pendiente: 0, preparando: 3 });
            expect(sumaDeEstados(final)).toBe(3);
        }
    });

    test('dos toques de "Listo" sobre la misma unidad: el segundo recibe 409', async () => {
        for (let vuelta = 0; vuelta < 3; vuelta++) {
            const { item } = await pedir(CAPPUCCINO, 1, { preparando: 1 });
            const respuestas = await Promise.all([
                preparar(cafeteria, item.id, 'PREPARANDO', 'LISTO'),
                preparar(cafeteria, item.id, 'PREPARANDO', 'LISTO')
            ]);
            expect(respuestas.map((r) => r.status).sort()).toEqual([200, 409]);
            expect(await contadoresDe(item.id)).toMatchObject({ preparando: 0, listo: 1 });
        }
    });

    test('cocina y el mesero entregan las mismas unidades a la vez: se entregan una sola vez (#423)', async () => {
        for (let vuelta = 0; vuelta < 5; vuelta++) {
            const { item } = await pedir(SANDWICH, 2, { listo: 2 });
            const respuestas = await Promise.all([entregar(cocina, item.id, 2), entregar(mesero, item.id, 2)]);
            expect(respuestas.map((r) => r.status).sort()).toEqual([200, 409]);
            // Los contadores del 409 le dicen a la pantalla que ya lo entregó otra persona
            expect(respuestas.find((r) => r.status === 409).body).toMatchObject({
                codigo: 'COMANDA_CAMBIO',
                comanda: { cantidad: 2, listo: 0, entregado: 2 }
            });
            expect(await contadoresDe(item.id)).toMatchObject({ cantidad: 2, listo: 0, entregado: 2 });
        }
    });

    test('dos cocineros y el mesero entregan de a una: ninguna unidad se entrega dos veces (#423)', async () => {
        for (let vuelta = 0; vuelta < 3; vuelta++) {
            const { item } = await pedir(SANDWICH, 5, { preparando: 2, listo: 3 });
            const respuestas = await Promise.all(
                [cocina, mesero, otroCocinero, cocina, mesero, otroCocinero].map((api) => entregar(api, item.id))
            );
            expect(respuestas.map((r) => r.status).sort()).toEqual([200, 200, 200, 409, 409, 409]);
            expect(await contadoresDe(item.id)).toMatchObject({ preparando: 2, listo: 0, entregado: 3 });
        }
    });

    test('un cocinero lo devuelve a preparación mientras el otro lo entrega: gana uno (#423)', async () => {
        for (let vuelta = 0; vuelta < 5; vuelta++) {
            const { item } = await pedir(SANDWICH, 1, { listo: 1 });
            const [entrega, vuelve] = await Promise.all([
                entregar(cocina, item.id),
                preparar(otroCocinero, item.id, 'LISTO', 'PREPARANDO')
            ]);
            expect([entrega.status, vuelve.status].sort()).toEqual([200, 409]);
            const entregado = entrega.status === 200 ? 1 : 0;
            expect(await contadoresDe(item.id)).toMatchObject({ listo: 0, entregado, preparando: 1 - entregado });
        }
    });

    test('cocina empieza un plato mientras el mesero baja la cantidad: gana uno y los contadores cuadran', async () => {
        const ganadores = new Set();
        for (let vuelta = 0; vuelta < 6; vuelta++) {
            const { item } = await pedir(SANDWICH, 2);
            const [deCocina, delMesero] = await Promise.all([
                preparar(cocina, item.id, 'PENDIENTE', 'PREPARANDO', 2),
                mesero.put(`/ordenes-productos/${item.id}`).send({ cantidad: 1 })
            ]);
            const final = await contadoresDe(item.id);
            expect(sumaDeEstados(final)).toBe(final.cantidad);

            if (deCocina.status === 200) {
                // Cocina llegó primero: el mesero ya no puede bajar por debajo de lo empezado (#43)
                ganadores.add('cocina');
                expect(delMesero.status).toBe(409);
                expect(delMesero.body.codigo).toBe('ITEM_EN_PREPARACION');
                expect(final).toMatchObject({ cantidad: 2, pendiente: 0, preparando: 2 });
            } else {
                // El mesero llegó primero: queda 1 pendiente y cocina no puede mover 2
                ganadores.add('mesero');
                expect(delMesero.status).toBe(200);
                expect(deCocina.status).toBe(409);
                expect(deCocina.body.codigo).toBe('COMANDA_CAMBIO');
                expect(final).toMatchObject({ cantidad: 1, pendiente: 1, preparando: 0 });
            }
        }
        expect(ganadores.size).toBeGreaterThan(0);
    });

    test('preparar mientras el mesero suma unidades no pierde ninguna', async () => {
        const { orden, item } = await pedir(SANDWICH, 4);
        const sandwich = await producto(SANDWICH);
        await Promise.all([
            ...Array.from({ length: 4 }, () =>
                mesero.post('/ordenes-productos').send({ orden_id: orden.id, producto_id: sandwich.id, cantidad: 1 })
            ),
            ...Array.from({ length: 4 }, () => preparar(cocina, item.id, 'PENDIENTE', 'PREPARANDO'))
        ]);
        const final = await contadoresDe(item.id);
        expect(final.cantidad).toBe(8);
        expect(final).toMatchObject({ pendiente: 4, preparando: 4 });
    });

    test('el mesero quitó la línea pendiente: cocina recibe 404 COMANDA_NO_EXISTE', async () => {
        const { orden, item } = await pedir(SANDWICH);
        await mesero
            .post('/ordenes-productos')
            .send({ orden_id: orden.id, producto_id: (await producto(CAPPUCCINO)).id, cantidad: 1 });
        expect((await mesero.delete(`/ordenes-productos/${item.id}`)).status).toBe(200);
        const res = await preparar(cocina, item.id, 'PENDIENTE', 'PREPARANDO');
        expect(res.status).toBe(404);
        expect(res.body.codigo).toBe('COMANDA_NO_EXISTE');
    });
});

describe('C8 · día cerrado, ids que no existen y órdenes cobradas', () => {
    test('con el día cerrado: preparar y entregar responden 409 DIA_CERRADO y la lista lo dice', async () => {
        const { item } = await pedir(SANDWICH, 2, { pendiente: 1, listo: 1 });
        await cerrarElDia();
        try {
            let res = await preparar(cocina, item.id, 'PENDIENTE', 'PREPARANDO');
            expect(res.status).toBe(409);
            expect(res.body.codigo).toBe('DIA_CERRADO');
            res = await entregar(mesero, item.id);
            expect(res.status).toBe(409);
            expect(res.body.codigo).toBe('DIA_CERRADO');
            expect((await listar(cocina)).dia_abierto).toBe(false);
        } finally {
            await reabrirElDia();
        }
        expect(await contadoresDe(item.id)).toMatchObject({ pendiente: 1, listo: 1, preparando: 0, entregado: 0 });
    });

    test('un id que no existe: 404 COMANDA_NO_EXISTE, no 500', async () => {
        let res = await preparar(cocina, 999999, 'PENDIENTE', 'PREPARANDO');
        expect(res.status).toBe(404);
        expect(res.body.codigo).toBe('COMANDA_NO_EXISTE');
        res = await entregar(mesero, 999999);
        expect(res.status).toBe(404);
    });

    test.each(['abc', '0', '1.5'])('un id mal escrito (%s): 400 COMANDA_INVALIDA', async (id) => {
        const res = await cocina
            .post(`/comandas/${id}/preparar`)
            .send({ desde: 'PENDIENTE', hacia: 'LISTO', cantidad: 1 });
        expect(res.status).toBe(400);
        expect(res.body.codigo).toBe('COMANDA_INVALIDA');
    });

    test('lo de una orden ya cobrada se sigue preparando y entregando', async () => {
        const { orden, item } = await pedir(CAPPUCCINO);
        expect((await cobrarEnEfectivo(cajero, orden.id)).status).toBe(201);
        const res = await preparar(cafeteria, item.id, 'PENDIENTE', 'LISTO');
        expect(res.status).toBe(200);
        expect(res.body.comanda.orden_pagada).toBe(true);
        expect((await entregar(mesero, item.id)).status).toBe(200);
    });

    test('POST /comandas/:id/avanzar ya no existe (lo reemplazan preparar y entregar)', async () => {
        const { item } = await pedir(SANDWICH);
        expect((await admin.post(`/comandas/${item.id}/avanzar`).send({})).status).toBe(404);
        expect((await contadoresDe(item.id)).pendiente).toBe(1);
    });
});
