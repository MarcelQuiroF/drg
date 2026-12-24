'use strict';

// #316 (ADR-016, decisión 5): lo que la caja muestra sin internet es lo que el servidor guarda al subir.
// Usa el código real del navegador (frontend/js/colaCaja.js, un módulo ES) con la foto real y la ruta real:
// se arma una cola como la armaría la pantalla, se sube y se compara la cuenta en centavos.
const { randomUUID } = require('crypto');
const { comoRol, iniciarSesion } = require('./soporte/api');
const { mesaLibre, juegoConPrecio } = require('./soporte/datos');
const { Producto, Orden, Cliente, Jornada, Configuracion } = require('../src/models');
const caja = require('../../frontend/js/colaCaja.js');

const MINUTO = 60 * 1000;
let api;
let sesion;
let cafe;
let torta;
let juego;

beforeAll(async () => {
    api = await comoRol('CAJERO');
    // Cinco monedas descuentan 2.35 Bs: un monto con centavos, para que un redondeo distinto se note (#382)
    await (await comoRol('ADMIN')).put('/puntos/configuracion').send({ valor_bs: 0.47 }).expect(200);
    sesion = await iniciarSesion('MESERO');
    const jornada = await Jornada.findOne({ where: { cerrada_en: null } });
    await jornada.update({ abierta_en: new Date(Date.now() - 180 * MINUTO) });
    // Precios con centavos impares: ahí es donde dos cálculos distintos dejarían de coincidir
    cafe = await Producto.create({ nombre: 'Café cuenta', precio: 9.35, zona: 'CAFETERIA' });
    torta = await Producto.create({ nombre: 'Torta cuenta', precio: 18.5, zona: 'COCINA' });
    juego = await juegoConPrecio('Juego cuenta', 12.25);
});

const leerFoto = async () => (await api.get('/sin-conexion/foto').expect(200)).body;

// La caja durante un corte: la foto, la cola y las acciones de la pantalla
function corte(foto) {
    const cola = [];
    const vista = () => caja.proyectar(foto, cola);
    return {
        cola,
        orden: (mesaId) => caja.ordenDeMesa(vista(), mesaId),
        hacer(accion) {
            const ahora = new Date().toISOString();
            for (const op of accion(foto, vista()))
                cola.push({
                    ...op,
                    clave: randomUUID(),
                    ocurrio_en: ahora,
                    jornada_id: foto.jornada.id,
                    foto_en: foto.hora_servidor,
                    sesion
                });
        }
    };
}

async function subir(cola) {
    const subida = await caja.subirCola(
        cola,
        async (lote) => {
            const res = await api.post('/sin-conexion/lotes').send(lote);
            return { ok: res.status === 200, status: res.status, cuerpo: res.body };
        },
        randomUUID
    );
    expect(subida.error).toBeNull();
    return subida.operaciones;
}

const conflictos = (operaciones) => operaciones.filter((o) => o.estado !== 'APLICADA').map((o) => [o.tipo, o.motivo]);
const centavos = (bs) => Math.round(Number(bs) * 100);

async function compararCuenta(ordenId, local) {
    const { body } = await api.get(`/ordenes/${ordenId}/cuenta`).expect(200);
    expect({
        total: centavos(body.total),
        pagado: centavos(body.pagado),
        descontado: body.lista_descuentos.map((d) => centavos(d.descontado))
    }).toEqual({
        total: local.total,
        pagado: local.pagado,
        descontado: local.descuentos.map((d) => d.descontado)
    });
}

test('una orden abierta, descontada y cobrada sin internet queda igual en el servidor', async () => {
    const mesa = await mesaLibre();
    const c = corte(await leerFoto());
    const mesaId = mesa.id;
    c.hacer((f, o) => caja.agregarProducto(f, o, { mesaId, productoId: torta.id, cantidad: 1 }, randomUUID));
    c.hacer((f, o) => caja.descontar(o, { mesaId, tipo: 'P', valor: '15', motivo: 'Demora' }, randomUUID));
    const cuenta = caja.cuentaDe(c.orden(mesaId));
    expect(cuenta.total).toBe(1573); // 15 % de 18.50, con la mitad del centavo a favor de la casa
    c.hacer((f, o) =>
        caja.cobrar(o, { mesaId, pagos: [{ tipo: 'EFECTIVO', monto: '15.73' }], falta: cuenta.falta }, randomUUID)
    );
    expect(c.orden(mesaId)).toBeNull();

    const operaciones = await subir(c.cola);
    expect(conflictos(operaciones)).toEqual([]);
    expect(operaciones.flatMap((o) => o.avisos)).toEqual([]);
    const orden = await Orden.findOne({ where: { clave: c.cola[0].orden } });
    expect(orden.finalizado).toBe(true);
    expect(Number(orden.total)).toBe(15.73);
    expect(orden.cobrada_en.toISOString()).toBe(c.cola.at(-1).ocurrio_en);
    await compararCuenta(orden.id, { ...cuenta, pagado: 1573 });
});

test('un descuento subido se puede quitar en un segundo corte, por su UUID', async () => {
    const mesaId = (await mesaLibre()).id;
    const primero = corte(await leerFoto());
    primero.hacer((f, o) => caja.agregarProducto(f, o, { mesaId, productoId: cafe.id, cantidad: 2 }, randomUUID));
    primero.hacer((f, o) => {
        const item = caja.ordenDeMesa(o, mesaId).lineas[0].ref;
        return caja.descontar(o, { mesaId, tipo: 'M', valor: '3', motivo: 'Frío', item }, randomUUID);
    });
    const operaciones = await subir(primero.cola);
    const foto = await leerFoto();
    const mapa = caja.actualizarMapa(caja.mapaVacio(), operaciones, foto);
    const vista = caja.proyectar(foto, [], mapa);
    const uuid = primero.cola.at(-1).datos.descuento;
    const [op] = caja.quitarDescuento(vista, { mesaId, descuento: uuid });
    const datos = { clave: randomUUID(), ocurrio_en: new Date().toISOString(), jornada_id: foto.jornada.id };
    expect(conflictos(await subir([{ ...op, ...datos, foto_en: foto.hora_servidor, sesion }]))).toEqual([]);
    const { body } = await api.get(`/ordenes/${foto.ordenes.find((o) => o.mesa_id === mesaId).id}/cuenta`);
    expect(body).toMatchObject({ total: 18.7, lista_descuentos: [] });
});

// ---------------------------------------------------------------------------------------------
// Muchas órdenes al azar. La semilla es fija: si falla, falla siempre igual y dice cuál.
// ---------------------------------------------------------------------------------------------

function azar(semilla) {
    let a = semilla;
    const siguiente = () => {
        a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
    const entero = (min, max) => min + Math.floor(siguiente() * (max - min + 1));
    return { entero, uno: (lista) => lista[entero(0, lista.length - 1)] };
}

// Una orden en línea antes del corte, con todo lo que la foto tiene que contar: un canje, un descuento de un
// ítem y un ítem pagado en la cuenta por ítems
async function ordenAntesDelCorte(mesaId, { entero }, telefono) {
    const orden_id = (await api.post('/ordenes').send({ mesa_id: mesaId }).expect(201)).body.orden.id;
    for (const producto_id of [cafe.id, torta.id])
        await api
            .post('/ordenes-productos')
            .send({ orden_id, producto_id, cantidad: entero(2, 4) })
            .expect(201);
    const modo = (await Orden.findByPk(orden_id)).modo_juegos;
    if (modo === 'ENTRADA')
        await api
            .put(`/ordenes/${orden_id}/entrada`)
            .send({ personas: entero(2, 4) })
            .expect(200);
    else await api.post('/ordenes-juegos').send({ orden_id, juego_id: juego.id, cantidad: 2 }).expect(201);
    const { body } = await api.get(`/ordenes/${orden_id}/cuenta`).expect(200);
    const [lineaCafe, lineaTorta] = body.productos.map((l) => l.id);
    await api
        .post(`/ordenes/${orden_id}/descuento`)
        .send({ porcentaje: entero(1, 40), comentario: 'Ítem', item: { tipo: 'producto', id: lineaTorta } })
        .expect(200);
    await api
        .post(`/ordenes/${orden_id}/canjes`)
        .send({ clave: randomUUID(), telefono, puntos: 5, comentario: 'Canje' })
        .expect((res) => expect([201, 409]).toContain(res.status)); // en modo entrada no se canjea (P-45)
    const { body: porItems } = await api.get(`/ordenes/${orden_id}/cuenta?productos=${lineaCafe}:1`).expect(200);
    await api
        .post(`/ordenes/${orden_id}/cobros`)
        .send({
            productos: [{ id: lineaCafe, cantidad: 1 }],
            pagos: [{ tipo: 'QR', monto: porItems.seleccion.a_cobrar }]
        })
        .expect(201);
}

// Una acción cualquiera de la pantalla. Lo que las reglas no permiten lanza un error y no entra a la cola.
function accionAlAzar({ entero, uno }, mesaId) {
    const ref = (o) => uno(caja.itemsDe(caja.ordenDeMesa(o, mesaId) ?? { lineas: [], personas: 0 }))?.ref;
    const pagar = (o, hasta) => {
        const orden = caja.ordenDeMesa(o, mesaId);
        const falta = orden ? caja.cuentaDe(orden).falta : 0;
        const monto = hasta < 0 ? Math.max(0, falta + hasta) : (hasta ?? entero(1, Math.max(1, falta + 60)));
        const qr = entero(0, monto);
        const pagos = [
            { tipo: 'QR', monto: (qr / 100).toFixed(2) },
            { tipo: 'EFECTIVO', monto: ((monto - qr) / 100).toFixed(2) }
        ].filter((p) => Number(p.monto) > 0);
        return caja.cobrar(o, { mesaId, pagos, falta }, randomUUID);
    };
    return uno([
        (f, o) =>
            caja.agregarProducto(
                f,
                o,
                { mesaId, productoId: uno([cafe.id, torta.id]), cantidad: entero(1, 5) },
                randomUUID
            ),
        (f, o) => caja.prestarJuego(f, o, { mesaId, juegoId: juego.id, cantidad: entero(1, 2) }, randomUUID),
        (f, o) => caja.fijarPersonas(f, o, { mesaId, personas: entero(0, 6) }, randomUUID),
        (f, o) => caja.quitar(o, { mesaId, linea: ref(o), cantidad: entero(1, 3) }),
        (f, o) => {
            const tipo = uno(['P', 'M']);
            const valor = tipo === 'P' ? entero(1, 100) : entero(1, 2500) / 100;
            const item = uno([null, ref(o)]);
            const pedido = { mesaId, tipo, valor, motivo: 'Al azar', item, confirmar: uno([true, false]) };
            return caja.descontar(o, pedido, randomUUID);
        },
        (f, o) =>
            caja.quitarDescuento(o, { mesaId, descuento: uno(caja.ordenDeMesa(o, mesaId)?.descuentos ?? [])?.ref }),
        (f, o) => caja.liberarMesa(o, { mesaId }),
        (f, o) => pagar(o, entero(1, 1500)),
        (f, o) => pagar(o),
        // Al borde de la tolerancia (RN-07): deja entre 0.45 y 0.55 sin cobrar
        (f, o) => pagar(o, -entero(45, 55)),
        (f, o) => pagar(o, 0)
    ]);
}

test.each([
    ['TAMANO', 1],
    ['TAMANO', 2],
    ['ENTRADA', 3],
    ['ENTRADA', 4]
])(
    'en modo %s, lo hecho al azar (semilla %i) se aplica sin conflictos y con los mismos centavos',
    async (modo, n) => {
        await Configuracion.update({ valor: modo }, { where: { clave: 'modo_cobro_juegos' } });
        const r = azar(n);
        const mesas = [];
        for (let i = 0; i < 8; i++) mesas.push((await mesaLibre()).id);
        const telefono = `7000000${n}`;
        await Cliente.create({ nombre: `Al azar ${n}`, telefono, puntos: 100 });
        // La mitad de las órdenes ya estaba abierta en línea
        for (const mesaId of mesas.slice(0, 4)) await ordenAntesDelCorte(mesaId, r, telefono);

        const foto = await leerFoto();
        expect(foto.configuracion.modo_cobro_juegos).toBe(modo);
        const c = corte(foto);
        const aceptadas = {};
        let rechazadas = 0;
        // La cuenta de cada orden después de su última operación, también de las que se cobraron
        const cuentas = new Map();
        for (let i = 0; i < 400; i++) {
            const mesaId = r.uno(mesas);
            const antes = c.cola.length;
            const previa = c.orden(mesaId);
            try {
                c.hacer(accionAlAzar(r, mesaId));
            } catch (error) {
                // Solo mensajes para la persona: un TypeError sería un error del código
                if (error.constructor !== Error) throw error;
                rechazadas++;
                continue;
            }
            const nuevas = c.cola.slice(antes);
            if (nuevas.length === 0) continue;
            const op = nuevas.at(-1);
            aceptadas[op.tipo] = (aceptadas[op.tipo] ?? 0) + 1;
            const orden = c.orden(mesaId);
            if (op.tipo === 'LIBERAR_MESA') {
                cuentas.delete(op.orden);
            } else if (orden) {
                cuentas.set(op.orden, { abierta: true, ...caja.cuentaDe(orden) });
            } else {
                const { pagado, ...cuenta } = caja.cuentaDe(previa);
                const suma = (op.datos.pagos ?? []).reduce((s, p) => s + centavos(p.monto), 0);
                cuentas.set(op.orden, { abierta: false, ...cuenta, pagado: pagado + suma });
            }
        }
        // Que de verdad se haya probado de todo
        expect(rechazadas).toBeGreaterThan(0);
        for (const tipo of ['PEDIR', 'QUITAR', 'DESCONTAR', 'QUITAR_DESCUENTO', 'COBRAR'])
            expect(aceptadas[tipo] ?? 0).toBeGreaterThan(0);

        expect(conflictos(await subir(c.cola))).toEqual([]);
        for (const [ref, local] of cuentas) {
            const where = typeof ref === 'number' ? { id: ref } : { clave: ref };
            const orden = await Orden.findOne({ where });
            expect(orden.finalizado).toBe(!local.abierta);
            await compararCuenta(orden.id, local);
        }
    },
    60000
);
