'use strict';

const crypto = require('crypto');
const { anonimo, comoRol, comoRolEnPedidos, cobrarEnEfectivo } = require('./soporte/api');
const { mesaLibre, juegoConPrecio } = require('./soporte/datos');
const {
    sequelize,
    Producto,
    Cliente,
    ContenedorProducto,
    ContenedorTransaccion,
    TamanoJuego,
    Jornada
} = require('../src/models');

const ruta = '/sin-conexion/foto';

test('salud sin sesión solo devuelve estado y hora', async () => {
    const { body } = await anonimo.get('/salud').expect(200);
    expect(body).toEqual({ estado: 'ok', hora: expect.any(String) });
    expect(new Date(body.hora).toISOString()).toBe(body.hora);
});

test('salud devuelve 503 si falla la base', async () => {
    const consulta = jest.spyOn(sequelize, 'query').mockRejectedValueOnce(new Error('detalle privado'));
    try {
        const res = await anonimo.get('/salud').expect(503);
        expect(res.text).not.toContain('detalle privado');
    } finally {
        consulta.mockRestore();
    }
});

test('la foto exige sesión de caja', async () => {
    await anonimo.get(ruta).expect(401);
    for (const rol of ['COCINA', 'CAFETERIA']) await (await comoRol(rol)).get(ruta).expect(403);
    await (await comoRolEnPedidos('MESERO')).get(ruta).expect(403);
});

// #316: lo que la caja necesita para no registrar sin internet algo que el servidor dejaría en conflicto
test('la foto dice qué unidades ya se pagaron por ítems y qué descuento es un canje, sin el teléfono', async () => {
    const api = await comoRol('CAJERO');
    const mesa = await mesaLibre();
    const te = await Producto.create({ nombre: 'Té foto', precio: 10, zona: 'CAFETERIA' });
    const juego = await juegoConPrecio('Juego pagado', 15);
    const orden_id = (await api.post('/ordenes').send({ mesa_id: mesa.id }).expect(201)).body.orden.id;
    await api.post('/ordenes-productos').send({ orden_id, producto_id: te.id, cantidad: 3 }).expect(201);
    await api.post('/ordenes-juegos').send({ orden_id, juego_id: juego.id, cantidad: 1 }).expect(201);
    // Un canje de 20 monedas que descuenta 4 Bs (#382)
    await (await comoRol('ADMIN')).put('/puntos/configuracion').send({ valor_bs: 0.2 }).expect(200);
    await Cliente.create({ nombre: 'Con monedas', telefono: '76543210', puntos: 100 });
    await api.post(`/ordenes/${orden_id}/descuento`).send({ monto: 1, comentario: 'Demora' }).expect(200);
    await api
        .post(`/ordenes/${orden_id}/canjes`)
        .send({ clave: crypto.randomUUID(), telefono: '76543210', puntos: 20, comentario: 'Canje' })
        .expect(201);
    const { body: cuenta } = await api.get(`/ordenes/${orden_id}/cuenta`).expect(200);
    // Dos cobros por ítems, uno mixto: las unidades no se cuentan una vez por cada pago
    const pagar = async (seleccion, pagos) =>
        api
            .post(`/ordenes/${orden_id}/cobros`)
            .send({ ...seleccion, pagos })
            .expect(201);
    const porCobrar = async (query) =>
        (await api.get(`/ordenes/${orden_id}/cuenta?${query}`).expect(200)).body.seleccion.a_cobrar;
    const lineaTe = cuenta.productos[0].id;
    const lineaJuego = cuenta.juegos[0].id;
    const primero = await porCobrar(`productos=${lineaTe}:2`);
    await pagar({ productos: [{ id: lineaTe, cantidad: 2 }] }, [
        { tipo: 'QR', monto: 5 },
        { tipo: 'EFECTIVO', monto: Number((primero - 5).toFixed(2)) }
    ]);
    const segundo = await porCobrar(`juegos=${lineaJuego}:1`);
    await pagar({ juegos: [{ id: lineaJuego, cantidad: 1 }] }, [{ tipo: 'EFECTIVO', monto: segundo }]);

    const { body, text } = await api.get(ruta).expect(200);
    const orden = body.ordenes.find((o) => o.id === orden_id);
    expect(orden.productos[0].cantidad_pagada).toBe(2);
    expect(orden.juegos[0].cantidad_pagada).toBe(1);
    expect(orden.pagado).toBeCloseTo(primero + segundo, 2);
    expect(orden.total).toBe(40);
    expect(orden.descuentos.map((d) => [d.comentario, d.es_canje])).toEqual([
        ['Demora', false],
        ['Canje', true]
    ]);
    expect(text).not.toContain('76543210');
});

test('foto de una orden con descuento y pago parcial, sin datos personales', async () => {
    const api = await comoRol('CAJERO');
    const mesa = await mesaLibre();
    const cafe = await Producto.create({ nombre: 'Café foto', precio: 10, zona: 'CAFETERIA' });
    const juego = await juegoConPrecio('Juego foto', 15);
    const baja = await juegoConPrecio('Fuera de catálogo', 12, { activado: false });
    const inactivo = await Producto.create({ nombre: 'Baja', precio: 5, zona: 'COCINA', activado: false });
    const {
        body: { orden }
    } = await api.post('/ordenes').send({ mesa_id: mesa.id }).expect(201);
    const orden_id = orden.id;
    await api
        .post('/ordenes-productos')
        .send({ orden_id, producto_id: cafe.id, cantidad: 2, comentario: 'Sin azúcar' })
        .expect(201);
    await api.post('/ordenes-juegos').send({ orden_id, juego_id: juego.id, cantidad: 1 }).expect(201);
    // #293: uno de los dos cafés ya salió en la comanda
    const lineaCafe = await ContenedorProducto.findOne({ where: { orden_id } });
    await api
        .post(`/ordenes/${orden_id}/impresiones`)
        .send({ clave: crypto.randomUUID(), zona: 'CAFETERIA', lineas: [{ linea: lineaCafe.id, cantidad: 1 }] })
        .expect(201);
    await api.post(`/ordenes/${orden_id}/descuento`).send({ monto: 3, comentario: 'Prueba' }).expect(200);
    await api
        .post(`/ordenes/${orden_id}/cobros`)
        .send({ pagos: [{ tipo: 'EFECTIVO', monto: 5 }] })
        .expect(201);
    const cliente = await Cliente.create({ nombre: 'Cliente privado', telefono: '71234567' });
    await ContenedorTransaccion.update({ cliente_id: cliente.id }, { where: { orden_id } });
    await cafe.update({ precio: 20 });
    await TamanoJuego.update({ precio: 30 }, { where: { id: juego.tamano_id } });

    const { body, text } = await api.get(ruta).expect(200);
    expect(text).not.toMatch(/"(ci|telefono|contrasenia|cliente[^"]*|reserva_id)"\s*:|Cliente privado|71234567/i);
    expect(body.empleado).toEqual({ id: expect.any(Number), nombre: expect.any(String) });
    expect(new Date(body.hora_servidor).toISOString()).toBe(body.hora_servidor);
    expect(body.jornada.id).toEqual(expect.any(Number));
    expect(body.configuracion).toMatchObject({
        modo_cobro_juegos: expect.any(String),
        precio_entrada: expect.any(String)
    });
    expect(body.mesas.find((m) => m.id === mesa.id).numero).toBe(mesa.numero);
    expect(body.pisos.some((p) => p.id === mesa.piso_id)).toBe(true);
    expect(body.productos.find((p) => p.id === cafe.id)).toMatchObject({ precio: '20.00', zona: 'CAFETERIA' });
    expect(body.juegos.find((j) => j.id === juego.id).precio).toBe('30.00');
    expect(body.tamanos.some((t) => t.id === juego.tamano_id)).toBe(true);
    expect(body.productos.some((p) => p.id === inactivo.id)).toBe(false);
    expect(body.juegos.some((j) => j.id === baja.id)).toBe(false);
    const abierta = body.ordenes.find((o) => o.id === orden_id);
    expect(abierta).toMatchObject({ mesa_numero: mesa.numero, total: 32, pagado: 5 });
    expect(abierta.descuentos).toHaveLength(1);
    expect(abierta.productos[0]).toMatchObject({
        precio_unitario: '10.00',
        comentario: 'Sin azúcar',
        cantidad_impresa: 1,
        cantidad_enviado: 0,
        cantidad_pagada: 0
    });
    expect(abierta.juegos[0].precio_unitario).toBe('15.00');
    expect((await cobrarEnEfectivo(api, orden_id)).status).toBe(201);
    await Jornada.update({ cerrada_en: new Date(), cerrada_por: body.empleado.id }, { where: { id: body.jornada.id } });
    const final = await (await comoRol('MESERO')).get(ruta).expect(200);
    expect(final.body.jornada).toBeNull();
    expect(final.body.ordenes.some((o) => o.id === orden_id)).toBe(false);
});
