'use strict';

// Historial de impresiones de la comanda (#293, RF-15, ADR-016 decisión 6): imprimir por zona lo que
// falta, desmarcar para reimprimir, una clave por impresión para que un reintento (o la subida sin
// internet) no duplique, y el bloqueo de la orden para que dos impresiones a la vez no salgan iguales.
const crypto = require('crypto');
const { comoRol, comoRolEnPedidos, anonimo, cobrarEnEfectivo, USUARIOS } = require('../soporte/api');
const { producto, mesaLibre } = require('../soporte/datos');
const { repetirCarrera } = require('../soporte/carreras');
const { ContenedorProducto, Empleado, Impresion, ImpresionLinea, Orden, sequelize } = require('../../src/models');
const impresionService = require('../../src/services/impresionService');

// Más que el pool por defecto de Sequelize (max: 5), como en pedidos.test.js
const REINTENTOS = 8;

let cajero;
let mesero;
let cappuccino; // CAFETERIA
let sandwich; // COCINA

beforeAll(async () => {
    cajero = await comoRol('CAJERO');
    mesero = await comoRol('MESERO');
    cappuccino = await producto('Cappuccino');
    sandwich = await producto('Sandwich de Pollo');
});

const nuevaClave = () => crypto.randomUUID();

// Una orden con 3 cappuccinos y 2 sándwiches. Devuelve la orden y sus dos líneas.
async function ordenConPedido() {
    const { body } = await cajero.post('/ordenes').send({ mesa_id: (await mesaLibre()).id });
    const ordenId = body.orden.id;
    await cajero.post('/ordenes-productos').send({ orden_id: ordenId, producto_id: cappuccino.id, cantidad: 3 });
    await cajero.post('/ordenes-productos').send({ orden_id: ordenId, producto_id: sandwich.id, cantidad: 2 });
    const lineas = await ContenedorProducto.findAll({ where: { orden_id: ordenId }, order: [['id', 'ASC']] });
    return { ordenId, cafes: lineas[0].id, sandwiches: lineas[1].id };
}

const imprimir = (api, ordenId, cuerpo) => api.post(`/ordenes/${ordenId}/impresiones`).send(cuerpo);
const desmarcar = (api, ordenId, cuerpo) => api.post(`/ordenes/${ordenId}/impresiones/desmarcar`).send(cuerpo);
const cafes = (linea, cantidad, clave = nuevaClave()) => ({
    clave,
    zona: 'CAFETERIA',
    lineas: [{ linea, cantidad }]
});

async function lineaDelListado(ordenId, linea) {
    const { body } = await cajero.get(`/ordenes/${ordenId}/impresiones`).expect(200);
    return body.lineas.find((l) => l.id === linea);
}

const contarImpresiones = (ordenId) => Impresion.count({ where: { orden_id: ordenId } });

describe('IM1 · imprimir', () => {
    test('201: guarda quién imprimió qué, y la línea queda con 2 impresas y 1 pendiente', async () => {
        const o = await ordenConPedido();
        const clave = nuevaClave();
        const res = await imprimir(cajero, o.ordenId, cafes(o.cafes, 2, clave));

        expect(res.status).toBe(201);
        expect(res.body.repetido).toBe(false);
        expect(res.body.avisos).toEqual([]);
        const empleado = await Empleado.findOne({ where: { ci: USUARIOS.CAJERO.ci } });
        expect(res.body.impresion).toMatchObject({
            orden_id: o.ordenId,
            tipo: 'IMPRESION',
            zona: 'CAFETERIA',
            clave,
            empleado: { id: empleado.id, nombre: empleado.nombre },
            lineas: [{ linea: o.cafes, producto_id: cappuccino.id, nombre: 'Cappuccino', cantidad: 2 }]
        });
        expect(new Date(res.body.impresion.ocurrio_en).getTime()).toBeLessThanOrEqual(Date.now());

        expect(await lineaDelListado(o.ordenId, o.cafes)).toMatchObject({
            zona: 'CAFETERIA',
            cantidad: 3,
            cantidad_impresa: 2,
            pendiente: 1
        });
        expect(await lineaDelListado(o.ordenId, o.sandwiches)).toMatchObject({ cantidad_impresa: 0, pendiente: 2 });
    });

    test('409 SUPERA_PENDIENTE al imprimir de nuevo lo ya impreso, sin guardar nada; lo que falta sí', async () => {
        const o = await ordenConPedido();
        await imprimir(cajero, o.ordenId, cafes(o.cafes, 2)).expect(201);

        const res = await imprimir(cajero, o.ordenId, cafes(o.cafes, 2));
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({ codigo: 'SUPERA_PENDIENTE', linea: o.cafes, pendiente: 1 });
        expect(await contarImpresiones(o.ordenId)).toBe(1);

        await imprimir(cajero, o.ordenId, cafes(o.cafes, 1)).expect(201);
        expect(await lineaDelListado(o.ordenId, o.cafes)).toMatchObject({ cantidad_impresa: 3, pendiente: 0 });
    });

    test('400: sin seleccionar nada, cantidades inválidas, líneas repetidas, sin clave o zona inválida', async () => {
        const o = await ordenConPedido();
        const malos = [
            { clave: nuevaClave(), zona: 'CAFETERIA', lineas: [] },
            { clave: nuevaClave(), zona: 'CAFETERIA' },
            cafes(o.cafes, 0),
            cafes(o.cafes, 1.5),
            {
                clave: nuevaClave(),
                zona: 'CAFETERIA',
                lineas: [
                    { linea: o.cafes, cantidad: 1 },
                    { linea: o.cafes, cantidad: 1 }
                ]
            },
            { zona: 'CAFETERIA', lineas: [{ linea: o.cafes, cantidad: 1 }] },
            cafes(o.cafes, 1, 'no-es-un-uuid'),
            { clave: nuevaClave(), zona: 'BARRA', lineas: [{ linea: o.cafes, cantidad: 1 }] }
        ];
        for (const cuerpo of malos) {
            const res = await imprimir(cajero, o.ordenId, cuerpo);
            expect({ cuerpo, status: res.status }).toEqual({ cuerpo, status: 400 });
        }
        expect(await contarImpresiones(o.ordenId)).toBe(0);
    });

    test('la zona se escribe como sea ("Cafetería") y se guarda normalizada', async () => {
        const o = await ordenConPedido();
        const res = await imprimir(cajero, o.ordenId, { ...cafes(o.cafes, 1), zona: 'Cafetería' }).expect(201);
        expect(res.body.impresion.zona).toBe('CAFETERIA');
    });

    test('400 LINEA_DE_OTRA_ZONA: un sándwich no sale en la comanda de cafetería', async () => {
        const o = await ordenConPedido();
        const res = await imprimir(cajero, o.ordenId, {
            clave: nuevaClave(),
            zona: 'CAFETERIA',
            lineas: [
                { linea: o.cafes, cantidad: 1 },
                { linea: o.sandwiches, cantidad: 1 }
            ]
        });
        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({ codigo: 'LINEA_DE_OTRA_ZONA', lineas: [o.sandwiches] });
        expect(await contarImpresiones(o.ordenId)).toBe(0);
    });

    test('400 LINEA_DE_OTRA_ORDEN: una línea de otra orden o ya quitada', async () => {
        const o = await ordenConPedido();
        const otra = await ordenConPedido();
        const res = await imprimir(cajero, o.ordenId, cafes(otra.cafes, 1));
        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({ codigo: 'LINEA_DE_OTRA_ORDEN', lineas: [otra.cafes] });

        await cajero.delete(`/ordenes-productos/${o.cafes}`).expect(200);
        const quitada = await imprimir(cajero, o.ordenId, cafes(o.cafes, 1));
        expect(quitada.body.codigo).toBe('LINEA_DE_OTRA_ORDEN');
    });

    test('404 si la orden no existe', async () => {
        await imprimir(cajero, 99999999, cafes(1, 1)).expect(404);
        await cajero.get('/ordenes/99999999/impresiones').expect(404);
    });

    test('se puede imprimir una orden ya cobrada: la cocina sigue preparando (#204)', async () => {
        const o = await ordenConPedido();
        expect((await cobrarEnEfectivo(cajero, o.ordenId)).status).toBe(201);
        expect((await Orden.findByPk(o.ordenId)).finalizado).toBe(true);
        await imprimir(cajero, o.ordenId, cafes(o.cafes, 3)).expect(201);
    });

    test('si bajan la cantidad después de imprimir, lo pendiente queda en 0, nunca negativo', async () => {
        const o = await ordenConPedido();
        await imprimir(cajero, o.ordenId, cafes(o.cafes, 3)).expect(201);
        // Bajar de 3 a 1 sigue las reglas de #43: lo impreso sigue en RECIBIDO, así que se puede
        await cajero.put(`/ordenes-productos/${o.cafes}`).send({ cantidad: 1 }).expect(200);
        expect(await lineaDelListado(o.ordenId, o.cafes)).toMatchObject({
            cantidad: 1,
            cantidad_impresa: 3,
            pendiente: 0
        });
    });
});

describe('IM2 · desmarcar para reimprimir', () => {
    test('desmarcar deja la unidad pendiente; el historial guarda la impresión y el desmarcado', async () => {
        const o = await ordenConPedido();
        await imprimir(cajero, o.ordenId, cafes(o.cafes, 3)).expect(201);

        const res = await desmarcar(mesero, o.ordenId, cafes(o.cafes, 1));
        expect(res.status).toBe(201);
        expect(res.body.impresion).toMatchObject({ tipo: 'DESMARCADO', lineas: [{ linea: o.cafes, cantidad: 1 }] });
        expect(await lineaDelListado(o.ordenId, o.cafes)).toMatchObject({ cantidad_impresa: 2, pendiente: 1 });

        await imprimir(cajero, o.ordenId, cafes(o.cafes, 1)).expect(201);
        const { body } = await cajero.get(`/ordenes/${o.ordenId}/impresiones`).expect(200);
        // Lo más nuevo primero
        expect(body.impresiones.map((i) => i.tipo)).toEqual(['IMPRESION', 'DESMARCADO', 'IMPRESION']);
        expect(body.lineas.find((l) => l.id === o.cafes)).toMatchObject({ cantidad_impresa: 3, pendiente: 0 });
    });

    test('409 SUPERA_IMPRESO: no se desmarca lo que no se imprimió', async () => {
        const o = await ordenConPedido();
        await imprimir(cajero, o.ordenId, cafes(o.cafes, 1)).expect(201);
        const res = await desmarcar(cajero, o.ordenId, cafes(o.cafes, 2));
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({ codigo: 'SUPERA_IMPRESO', linea: o.cafes, impresa: 1 });
        expect(await contarImpresiones(o.ordenId)).toBe(1);
    });
});

describe('IM3 · clave de idempotencia', () => {
    test('un reintento con la misma clave y lo mismo responde 200 repetido y no imprime dos veces', async () => {
        const o = await ordenConPedido();
        const cuerpo = cafes(o.cafes, 2);
        const primera = await imprimir(cajero, o.ordenId, cuerpo).expect(201);
        // Las líneas en otro orden o la clave en mayúsculas son lo mismo
        const otra = await imprimir(cajero, o.ordenId, { ...cuerpo, clave: cuerpo.clave.toUpperCase() });
        expect(otra.status).toBe(200);
        expect(otra.body.repetido).toBe(true);
        expect(otra.body.impresion.id).toBe(primera.body.impresion.id);
        expect(await contarImpresiones(o.ordenId)).toBe(1);
    });

    test('409 CLAVE_USADA: la misma clave con otra cantidad, otra orden, otro tipo u otra persona', async () => {
        const o = await ordenConPedido();
        const otra = await ordenConPedido();
        const cuerpo = cafes(o.cafes, 1);
        await imprimir(cajero, o.ordenId, cuerpo).expect(201);

        const intentos = [
            imprimir(cajero, o.ordenId, { ...cuerpo, lineas: [{ linea: o.cafes, cantidad: 2 }] }),
            imprimir(cajero, otra.ordenId, { ...cuerpo, lineas: [{ linea: otra.cafes, cantidad: 1 }] }),
            desmarcar(cajero, o.ordenId, cuerpo),
            imprimir(mesero, o.ordenId, cuerpo)
        ];
        for (const res of await Promise.all(intentos)) {
            expect(res.status).toBe(409);
            expect(res.body.codigo).toBe('CLAVE_USADA');
        }
        expect(await contarImpresiones(o.ordenId)).toBe(1);
        expect(await contarImpresiones(otra.ordenId)).toBe(0);
    });

    test('un reintento responde lo guardado aunque después se desmarcó lo impreso', async () => {
        const o = await ordenConPedido();
        const cuerpo = cafes(o.cafes, 3);
        await imprimir(cajero, o.ordenId, cuerpo).expect(201);
        await desmarcar(cajero, o.ordenId, cafes(o.cafes, 3)).expect(201);
        // Sin la clave, este reintento imprimiría de nuevo las 3 (ahora están pendientes)
        await imprimir(cajero, o.ordenId, cuerpo).expect(200);
        expect(await lineaDelListado(o.ordenId, o.cafes)).toMatchObject({ cantidad_impresa: 0, pendiente: 3 });
    });

    test(`${REINTENTOS} reintentos simultáneos con la misma clave: uno imprime, los demás responden repetido`, async () => {
        const o = await ordenConPedido();
        const cuerpo = cafes(o.cafes, 2);
        const respuestas = await Promise.all(
            Array.from({ length: REINTENTOS }, () => imprimir(cajero, o.ordenId, cuerpo))
        );
        const estados = respuestas.map((r) => r.status).sort();
        expect(estados).toEqual([200, 200, 200, 200, 200, 200, 200, 201]);
        expect(await contarImpresiones(o.ordenId)).toBe(1);
        expect(await lineaDelListado(o.ordenId, o.cafes)).toMatchObject({ cantidad_impresa: 2 });
    });
});

describe('IM4 · concurrencia', () => {
    test('dos impresiones distintas de las mismas unidades a la vez: una imprime, la otra recibe 409', async () => {
        const estados = await repetirCarrera(5, () => {
            // Cada ronda, su orden: la creamos dentro de la promesa para lanzar los dos pedidos juntos
            const ronda = ordenConPedido();
            return [0, 1].map(async () => {
                const o = await ronda;
                return imprimir(cajero, o.ordenId, cafes(o.cafes, 2));
            });
        });
        for (const ronda of estados) expect(ronda).toEqual([201, 409]);
    });

    test('bajar la cantidad e imprimir a la vez: nunca queda impreso más de lo que había', async () => {
        for (let ronda = 0; ronda < 5; ronda++) {
            const o = await ordenConPedido();
            await Promise.all([
                imprimir(cajero, o.ordenId, cafes(o.cafes, 3)),
                cajero.put(`/ordenes-productos/${o.cafes}`).send({ cantidad: 1 })
            ]);
            const linea = await lineaDelListado(o.ordenId, o.cafes);
            // O se imprimió primero (3 de 3, después bajó a 1) o bajó primero (y las 3 no entraban)
            expect([0, 3]).toContain(linea.cantidad_impresa);
            expect(linea.pendiente).toBe(Math.max(0, linea.cantidad - linea.cantidad_impresa));
        }
    });
});

describe('IM5 · permisos', () => {
    test('cocina y cafetería no imprimen ni ven el historial; sin sesión, 401', async () => {
        const o = await ordenConPedido();
        for (const rol of ['COCINA', 'CAFETERIA']) {
            const api = await comoRol(rol);
            await imprimir(api, o.ordenId, cafes(o.cafes, 1)).expect(403);
            await desmarcar(api, o.ordenId, cafes(o.cafes, 1)).expect(403);
            await api.get(`/ordenes/${o.ordenId}/impresiones`).expect(403);
        }
        await imprimir(anonimo, o.ordenId, cafes(o.cafes, 1)).expect(401);
    });

    test('el mesero imprime desde la caja y desde la PWA (ordenes.tomar)', async () => {
        const o = await ordenConPedido();
        await imprimir(mesero, o.ordenId, cafes(o.cafes, 1)).expect(201);
        await imprimir(await comoRolEnPedidos('MESERO'), o.ordenId, cafes(o.cafes, 1)).expect(201);
    });
});

describe('IM6 · impresión hecha sin internet (registrarEnOrden con comoHecho, para #288)', () => {
    const empleadoId = async () => (await Empleado.findOne({ where: { ci: USUARIOS.CAJERO.ci } })).id;
    const registrar = (ordenId, pedido, opciones) =>
        sequelize.transaction(async (t) => {
            const orden = await Orden.findByPk(ordenId, { transaction: t, lock: t.LOCK.UPDATE });
            return impresionService.registrarEnOrden(orden, pedido, { empleadoId: await empleadoId(), ...opciones }, t);
        });

    test('el papel ya salió: imprimir de más, de otra zona o una línea quitada se guarda con aviso', async () => {
        const o = await ordenConPedido();
        await imprimir(cajero, o.ordenId, cafes(o.cafes, 3)).expect(201);
        await cajero.delete(`/ordenes-productos/${o.sandwiches}`).expect(200);
        const hora = new Date(Date.now() - 10 * 60 * 1000);

        const { impresion, avisos } = await registrar(
            o.ordenId,
            {
                tipo: 'IMPRESION',
                clave: nuevaClave(),
                zona: 'CAFETERIA',
                lineas: [
                    { linea: o.cafes, cantidad: 1 },
                    { linea: o.sandwiches, cantidad: 2 }
                ]
            },
            { hora, comoHecho: true }
        );

        expect(new Date(impresion.ocurrio_en).toISOString()).toBe(hora.toISOString());
        expect(avisos).toEqual([
            { codigo: 'ZONA_DISTINTA', lineas: [o.sandwiches] },
            { codigo: 'IMPRESO_DE_MAS', linea: o.cafes, pendiente: 0, impresa: 1 },
            { codigo: 'IMPRESO_DE_MAS', linea: o.sandwiches, pendiente: 0, impresa: 2 }
        ]);
        expect(await lineaDelListado(o.ordenId, o.cafes)).toMatchObject({ cantidad_impresa: 4, pendiente: 0 });
    });

    test('sin comoHecho siguen las reglas de siempre, y un desmarcado nunca se relaja', async () => {
        const o = await ordenConPedido();
        const pedido = (tipo) => ({
            tipo,
            clave: nuevaClave(),
            zona: 'CAFETERIA',
            lineas: [{ linea: o.cafes, cantidad: 4 }]
        });
        await expect(registrar(o.ordenId, pedido('IMPRESION'), {})).rejects.toMatchObject({ status: 409 });
        await expect(registrar(o.ordenId, pedido('DESMARCADO'), { comoHecho: true })).rejects.toMatchObject({
            status: 409
        });
        expect(await contarImpresiones(o.ordenId)).toBe(0);
    });
});

describe('IM7 · la base', () => {
    test('la clave es única y la cantidad positiva aunque se escriba sin pasar por la API', async () => {
        const o = await ordenConPedido();
        const res = await imprimir(cajero, o.ordenId, cafes(o.cafes, 1)).expect(201);
        const fila = await Impresion.findByPk(res.body.impresion.id);
        await expect(
            sequelize.query(
                `INSERT INTO impresion (orden_id, tipo, zona, clave, huella, empleado_id, ocurrio_en)
                 VALUES (:orden, 'IMPRESION', 'CAFETERIA', :clave, :huella, :empleado, now())`,
                {
                    replacements: {
                        orden: o.ordenId,
                        clave: fila.clave,
                        huella: fila.huella,
                        empleado: fila.empleado_id
                    }
                }
            )
        ).rejects.toMatchObject({ parent: { constraint: 'impresion_clave_unica' } });
        await expect(
            ImpresionLinea.update({ cantidad: 0 }, { where: { impresion_id: fila.id }, validate: false })
        ).rejects.toMatchObject({ parent: { constraint: 'impresion_linea_cantidad_positiva' } });
    });

    test('borrar físicamente la orden se lleva su historial de impresiones', async () => {
        const o = await ordenConPedido();
        await imprimir(cajero, o.ordenId, cafes(o.cafes, 1)).expect(201);
        await sequelize.query('DELETE FROM orden WHERE id = :id', { replacements: { id: o.ordenId } });
        expect(await contarImpresiones(o.ordenId)).toBe(0);
    });
});
